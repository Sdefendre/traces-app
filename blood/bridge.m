#import "platform.h"
#import <WebKit/WebKit.h>

// This panel only loads the signed bundle's local bridge document.
typedef void (^Reply)(id, NSString *);
@interface TracesPanel : NSObject <WKScriptMessageHandlerWithReply, NSWindowDelegate, WKNavigationDelegate>
@property(nonatomic,strong) NSWindow *window;
@property(nonatomic,strong) WKWebView *view;
@property(nonatomic,strong) NSData *pending;
@property(nonatomic) uint64_t voiceRequest;
@property(nonatomic,copy) Reply reply;
@property(nonatomic,strong) NSURLSessionDataTask *call;
@end

static TracesPanel *panel;
static uint64_t sequence;

@implementation TracesPanel
- (void)webView:(WKWebView *)view decidePolicyForNavigationAction:(WKNavigationAction *)action
 decisionHandler:(void (^)(WKNavigationActionPolicy))decision {
    NSURL *local = [NSBundle.mainBundle URLForResource:@"bridge" withExtension:@"html"];
    decision(action.targetFrame.isMainFrame && [action.request.URL isEqual:local]
             ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}

- (void)windowWillClose:(NSNotification *)notification {
    [self.call cancel];
    [self.view.configuration.userContentController removeScriptMessageHandlerForName:@"traces"
        contentWorld:WKContentWorld.pageWorld];
    if (self.reply) self.reply(nil, @"Panel closed");
    self.reply = nil;
    self.view = nil;
    self.window = nil;
    panel = nil;
}

- (void)userContentController:(WKUserContentController *)controller
 didReceiveScriptMessage:(WKScriptMessage *)message replyHandler:(Reply)reply {
    if (!message.frameInfo.isMainFrame || message.webView != self.view ||
        ![message.body isKindOfClass:NSDictionary.class]) return reply(nil, @"Invalid frame");
    NSString *action = message.body[@"action"], *value = message.body[@"value"];
    if (![value isKindOfClass:NSString.class] || ![action isKindOfClass:NSString.class])
        return reply(nil, @"Invalid message");
    if ([action isEqual:@"stop"]) {
        [self.call cancel];
        self.call = nil;
        if (self.voiceRequest) {
            self.voiceRequest = 0;
            self.pending = nil;
            self.reply(nil, @"Voice stopped");
            self.reply = nil;
        }
        return reply(@YES, nil);
    }
    if ([action isEqual:@"grok"]) {
        NSString *key = NSProcessInfo.processInfo.environment[@"TRACES_BLOOD_XAI_KEY"] ?: storedProviderKey(4);
        if (!key.length || self.call) return reply(nil, @"Check xAI configuration");
        NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:
            [NSURL URLWithString:@"https://api.x.ai/v1/realtime/client_secrets"]];
        req.HTTPMethod = @"POST";
        req.HTTPBody = [NSJSONSerialization dataWithJSONObject:@{@"expires_after":@{@"seconds":@300}} options:0 error:nil];
        [req setValue:[@"Bearer " stringByAppendingString:key] forHTTPHeaderField:@"Authorization"];
        [req setValue:@"application/json" forHTTPHeaderField:@"Content-Type"];
        NSURLSession *session = [NSURLSession sessionWithConfiguration:NSURLSessionConfiguration.ephemeralSessionConfiguration];
        self.call = [session dataTaskWithRequest:req completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
            dispatch_async(dispatch_get_main_queue(), ^{
                if (error.code != NSURLErrorCancelled) self.call = nil;
                NSInteger status = [(NSHTTPURLResponse *)response statusCode];
                id json = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
                NSString *token = [json isKindOfClass:NSDictionary.class] ? json[@"value"] ?: json[@"client_secret"] : nil;
                if (!error && status >= 200 && status < 300 && [token isKindOfClass:NSString.class] && token.length)
                    reply(token, nil);
                else reply(nil, @"Grok connection failed");
            });
        }];
        [self.call resume];
        [session finishTasksAndInvalidate];
        return;
    }
    if ([action isEqual:@"offer"]) {
        NSString *key = NSProcessInfo.processInfo.environment[@"TRACES_BLOOD_OPENAI_KEY"] ?: storedProviderKey(1);
        if (!key.length || self.call || ![value hasPrefix:@"v=0"] || value.length > 131072)
            return reply(nil, @"Check OpenAI configuration");
        NSString *voice = message.body[@"voice"];
        if (![voice isKindOfClass:NSString.class] ||
            ![@[@"alloy", @"ash", @"ballad", @"coral", @"echo", @"sage", @"shimmer", @"verse"] containsObject:voice])
            return reply(nil, @"Invalid voice");
        NSString *boundary = NSUUID.UUID.UUIDString;
        NSString *body = [NSString stringWithFormat:
            @"--%@\r\nContent-Disposition: form-data; name=\"sdp\"\r\n\r\n%@\r\n"
             "--%@\r\nContent-Disposition: form-data; name=\"session\"\r\n\r\n"
             "{\"type\":\"realtime\",\"model\":\"gpt-realtime\",\"audio\":{\"output\":{\"voice\":\"%@\"}}}\r\n--%@--\r\n",
            boundary, value, boundary, voice, boundary];
        NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:
            [NSURL URLWithString:@"https://api.openai.com/v1/realtime/calls"]];
        req.HTTPMethod = @"POST";
        req.HTTPBody = [body dataUsingEncoding:NSUTF8StringEncoding];
        [req setValue:[@"Bearer " stringByAppendingString:key] forHTTPHeaderField:@"Authorization"];
        [req setValue:[@"multipart/form-data; boundary=" stringByAppendingString:boundary] forHTTPHeaderField:@"Content-Type"];
        NSURLSession *session = [NSURLSession sessionWithConfiguration:NSURLSessionConfiguration.ephemeralSessionConfiguration];
        self.call = [session dataTaskWithRequest:req completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
            dispatch_async(dispatch_get_main_queue(), ^{
                if (!error) self.call = nil;
                else if (error.code != NSURLErrorCancelled) self.call = nil;
                NSString *sdp = data ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
                if (!error && [(NSHTTPURLResponse *)response statusCode] == 201 && [sdp hasPrefix:@"v=0"])
                    reply(sdp, nil);
                else reply(nil, @"Voice connection failed");
            });
        }];
        [self.call resume];
        [session finishTasksAndInvalidate];
        return;
    }
    BOOL voiceTool = [action isEqual:@"voice-openai"] || [action isEqual:@"voice-grok"];
    if (voiceTool && !self.reply && value.length <= 65536) {
        self.voiceRequest = ++sequence;
        self.pending = [NSJSONSerialization dataWithJSONObject:message.body options:0 error:nil];
        self.reply = reply;
        return;
    }
    if (self.reply || value.length > 4096 ||
        !([action isEqual:@"search-notes"] || [action isEqual:@"open-note"]))
        return reply(nil, @"Tool busy or invalid");
    self.pending = [NSJSONSerialization dataWithJSONObject:@{@"action":action,@"value":value} options:0 error:nil];
    self.reply = reply;
}
@end

void traces_show(void) {
    if (panel) { [panel.window makeKeyAndOrderFront:nil]; return; }
    NSURL *url = [NSBundle.mainBundle URLForResource:@"bridge" withExtension:@"html"];
    if (!url) { NSBeep(); return; }
    panel = [TracesPanel new];
    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    config.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
    config.mediaTypesRequiringUserActionForPlayback = WKAudiovisualMediaTypeNone;
    [config.userContentController addScriptMessageHandlerWithReply:panel contentWorld:WKContentWorld.pageWorld name:@"traces"];
    NSRect rect = NSMakeRect(0,0,430,355);
    panel.view = [[WKWebView alloc] initWithFrame:rect configuration:config];
    panel.view.navigationDelegate = panel;
    panel.window = [[NSWindow alloc] initWithContentRect:rect styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskClosable backing:NSBackingStoreBuffered defer:NO];
    panel.window.releasedWhenClosed = NO;
    panel.window.title = @"Traces Blood";
    panel.window.delegate = panel;
    panel.window.contentView = panel.view;
    [panel.window center];
    [panel.window makeKeyAndOrderFront:nil];
    [panel.view loadFileURL:url allowingReadAccessToURL:url.URLByDeletingLastPathComponent];
}

uint64_t traces_voice_request(void) { return panel.voiceRequest; }
uint64_t traces_size(void) { return panel.pending.length; }
void traces_read(uint8_t *buf, uint64_t len) {
    if (len == panel.pending.length) [panel.pending getBytes:buf length:len];
}
void traces_reply(const uint8_t *bytes, uint64_t len) {
    Reply reply = panel.reply;
    panel.voiceRequest = 0;
    panel.pending = nil;
    panel.reply = nil;
    if (reply) reply([NSJSONSerialization JSONObjectWithData:[NSData dataWithBytes:bytes length:len] options:0 error:nil], nil);
}
