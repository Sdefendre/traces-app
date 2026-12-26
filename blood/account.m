// macOS services for the system browser, loopback callback and token validation.
// State is main-thread confined. Only the one-shot loopback reader runs off-main.
#import <AppKit/AppKit.h>
#import <Security/Security.h>
#import <CommonCrypto/CommonDigest.h>
#include <arpa/inet.h>
#include <poll.h>
#include <unistd.h>

static NSString *const issuer = @"https://auth.openai.com";
static NSString *const resource = @"https://api.openai.com/v1";
static NSString *const dynamicClient = @"dynamic_agent_client";
static NSString *const plan = @"chatgpt.tokens.use.direct";
static NSData *bearer;
static NSDate *expiration;
static int32_t status;
static unsigned generation;

static NSString *string(id value) { return [value isKindOfClass:NSString.class] ? value : nil; }
static NSDictionary *object(NSData *bytes) {
    id value = bytes ? [NSJSONSerialization JSONObjectWithData:bytes options:0 error:nil] : nil;
    return [value isKindOfClass:NSDictionary.class] ? value : nil;
}
static NSString *base64url(NSData *data) {
    NSString *s = [data base64EncodedStringWithOptions:0];
    s = [s stringByReplacingOccurrencesOfString:@"+" withString:@"-"];
    s = [s stringByReplacingOccurrencesOfString:@"/" withString:@"_"];
    return [s stringByReplacingOccurrencesOfString:@"=" withString:@""];
}
static NSData *decode(NSString *s) {
    if (!s.length || s.length % 4 == 1) return nil;
    s = [s stringByReplacingOccurrencesOfString:@"-" withString:@"+"];
    s = [s stringByReplacingOccurrencesOfString:@"_" withString:@"/"];
    while (s.length % 4) s = [s stringByAppendingString:@"="];
    return [[NSData alloc] initWithBase64EncodedString:s options:0];
}
static NSString *randomValue(void) {
    uint8_t bytes[32];
    if (SecRandomCopyBytes(kSecRandomDefault,sizeof bytes,bytes)) return nil;
    return base64url([NSData dataWithBytes:bytes length:sizeof bytes]);
}
static NSString *query(NSDictionary *values) {
    NSCharacterSet *allowed = [NSCharacterSet characterSetWithCharactersInString:
        @"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~"];
    NSMutableArray *parts = [NSMutableArray array];
    for (NSString *key in values)
        [parts addObject:[NSString stringWithFormat:@"%@=%@",key,[values[key] stringByAddingPercentEncodingWithAllowedCharacters:allowed]]];
    return [parts componentsJoinedByString:@"&"];
}

// Convert the two public JWK fields into the PKCS#1 representation used by SecKey.
static NSData *der(uint8_t tag, NSData *data) {
    NSUInteger n = data.length;
    uint8_t header[] = {tag,0x82,(uint8_t)(n>>8),(uint8_t)n};
    if (n < 128) header[1] = n;
    else if (n < 256) { header[1] = 0x81; header[2] = n; }
    NSMutableData *result = [NSMutableData dataWithBytes:header length:n<128?2:n<256?3:4];
    [result appendData:data];
    return result;
}
static NSData *integer(NSData *bytes) {
    NSMutableData *data = [NSMutableData data];
    if (((const uint8_t *)bytes.bytes)[0] & 128) [data appendBytes:"\0" length:1];
    [data appendData:bytes];
    return der(2,data);
}
static BOOL validToken(NSString *jwt, NSDictionary *jwks, NSString *client, NSString *nonce) {
    NSArray *pieces = [jwt componentsSeparatedByString:@"."];
    if (pieces.count != 3 || ![jwks[@"keys"] isKindOfClass:NSArray.class]) return NO;
    NSDictionary *head = object(decode(pieces[0]));
    if (![head[@"alg"] isEqual:@"RS256"] || !string(head[@"kid"]).length) return NO;
    NSData *sig = decode(pieces[2]);
    if (!sig.length) return NO;
    BOOL valid = NO;
    for (NSDictionary *key in jwks[@"keys"]) {
        if (![key isKindOfClass:NSDictionary.class] || ![key[@"kid"] isEqual:head[@"kid"]] ||
            ![key[@"kty"] isEqual:@"RSA"] || (key[@"use"] && ![key[@"use"] isEqual:@"sig"]) ||
            (key[@"alg"] && ![key[@"alg"] isEqual:@"RS256"])) continue;
        NSData *n = decode(string(key[@"n"])), *e = decode(string(key[@"e"]));
        if (n.length < 256 || n.length > 1024 || !e.length || e.length > 8) return NO;
        NSMutableData *body = [integer(n) mutableCopy];
        [body appendData:integer(e)];
        NSDictionary *attrs = @{(__bridge id)kSecAttrKeyType:(__bridge id)kSecAttrKeyTypeRSA,
                                (__bridge id)kSecAttrKeyClass:(__bridge id)kSecAttrKeyClassPublic};
        SecKeyRef rsa = SecKeyCreateWithData((__bridge CFDataRef)der(0x30,body),(__bridge CFDictionaryRef)attrs,NULL);
        if (!rsa) return NO;
        NSData *message = [[NSString stringWithFormat:@"%@.%@",pieces[0],pieces[1]] dataUsingEncoding:NSUTF8StringEncoding];
        valid = SecKeyVerifySignature(rsa,kSecKeyAlgorithmRSASignatureMessagePKCS1v15SHA256,
                                      (__bridge CFDataRef)message,(__bridge CFDataRef)sig,NULL);
        CFRelease(rsa);
        break;
    }
    if (!valid) return NO;
    NSDictionary *claims = object(decode(pieces[1]));
    id aud = claims[@"aud"];
    BOOL audience = [aud isEqual:client] || ([aud isKindOfClass:NSArray.class] && [aud containsObject:client] &&
        ([aud count] == 1 || [claims[@"azp"] isEqual:client]));
    return audience && [claims[@"iss"] isEqual:issuer] && [claims[@"nonce"] isEqual:nonce] &&
        string(claims[@"sub"]).length && [claims[@"exp"] isKindOfClass:NSNumber.class] &&
        [claims[@"exp"] doubleValue] > NSDate.date.timeIntervalSince1970;
}

static NSDictionary *callback(NSString *line, NSString *state, NSString *registered) {
    NSArray *parts = [line componentsSeparatedByString:@" "];
    if (parts.count != 3 || ![parts[0] isEqual:@"GET"] || ![parts[1] hasPrefix:@"/auth/callback?"]) return nil;
    NSMutableDictionary *params = [NSMutableDictionary dictionary];
    for (NSURLQueryItem *item in [NSURLComponents componentsWithString:parts[1]].queryItems) {
        if (params[item.name] || !item.value) return nil;
        params[item.name] = item.value;
    }
    if (![params[@"state"] isEqual:state] || params[@"error"] || !string(params[@"code"]).length) return nil;
    NSString *client = params[@"client_id"] ?: registered;
    if (!client.length || [client isEqual:dynamicClient] || (registered && ![client isEqual:registered])) return nil;
    params[@"client_id"] = client;
    return params;
}

static void requestJSON(NSString *path, NSDictionary *form, unsigned attempt, void (^finish)(NSDictionary *)) {
    NSMutableURLRequest *req = [NSMutableURLRequest requestWithURL:[NSURL URLWithString:[issuer stringByAppendingString:path]]];
    if (form) {
        req.HTTPMethod = @"POST";
        req.HTTPBody = [query(form) dataUsingEncoding:NSUTF8StringEncoding];
        [req setValue:@"application/x-www-form-urlencoded" forHTTPHeaderField:@"Content-Type"];
    }
    NSURLSession *session = [NSURLSession sessionWithConfiguration:NSURLSessionConfiguration.ephemeralSessionConfiguration];
    [[session dataTaskWithRequest:req completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            if (generation != attempt) return;
            NSDictionary *json = object(data);
            if (error || !json || [(NSHTTPURLResponse *)response statusCode] != 200) { status = -1; return; }
            finish(json);
        });
    }] resume];
    [session finishTasksAndInvalidate];
}

static NSDictionary *readCallback(int listener, NSString *state, NSString *registered) {
    struct pollfd wait = {.fd=listener,.events=POLLIN};
    if (poll(&wait,1,120000) <= 0) return nil;
    int conn = accept(listener,NULL,NULL);
    if (conn < 0) return nil;
    int yes = 1;
    setsockopt(conn,SOL_SOCKET,SO_NOSIGPIPE,&yes,sizeof yes);
    struct timeval limit = {3,0};
    setsockopt(conn,SOL_SOCKET,SO_RCVTIMEO,&limit,sizeof limit);
    char data[16385] = {0};
    size_t length = 0;
    while (length < sizeof(data)-1 && !strstr(data,"\r\n\r\n")) {
        ssize_t n = read(conn,data+length,sizeof(data)-1-length);
        if (n <= 0) break;
        length += n;
    }
    NSString *line = [[NSString stringWithUTF8String:data] componentsSeparatedByString:@"\r\n"].firstObject;
    NSDictionary *result = callback(line,state,registered);
    const char reply[] = "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\nConnection: close\r\n\r\nReturn to Traces Blood to check sign-in.";
    send(conn,reply,sizeof(reply)-1,0);
    close(conn);
    return result;
}

#import "sessions.h"

void traces_logout(void) {
    if (activeSubject && [remembered containsObject:activeSubject]) {
        storageFailure = !forgetSession(activeSubject);
        if (storageFailure) return;
    }
    NSUInteger i = sessionIndex(activeSubject);
    if (i != NSNotFound) [sessions removeObjectAtIndex:i];
    detachSession();
}

static void loginWithRegistration(BOOL fresh) {
    if (status == 1 || status == 3) return;
    detachSession();
    status = -1;
    unsigned attempt = generation;
    NSString *state = randomValue(), *nonce = randomValue(), *verifier = randomValue();
    if (!state || !nonce || !verifier) return;
    uint8_t hash[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(verifier.UTF8String,(CC_LONG)verifier.length,hash);
    int listener = socket(AF_INET,SOCK_STREAM,0);
    if (listener < 0) return;
    fcntl(listener,F_SETFD,FD_CLOEXEC);
    struct sockaddr_in addr = {.sin_len=sizeof(addr),.sin_family=AF_INET,.sin_addr.s_addr=htonl(INADDR_LOOPBACK)};
    socklen_t size = sizeof(addr);
    if (bind(listener,(struct sockaddr *)&addr,size) || listen(listener,1) ||
        getsockname(listener,(struct sockaddr *)&addr,&size)) { close(listener); return; }
    NSString *uri = [NSString stringWithFormat:@"http://127.0.0.1:%d/auth/callback",ntohs(addr.sin_port)];
    NSUserDefaults *prefs = NSUserDefaults.standardUserDefaults;
    NSString *host = [prefs stringForKey:@"TracesBloodHost"];
    if (!host) {
        host = [@"urn:uuid:" stringByAppendingString:NSUUID.UUID.UUIDString.lowercaseString];
        [prefs setObject:host forKey:@"TracesBloodHost"];
    }
    NSString *existing = fresh ? nil : [prefs stringForKey:@"TracesBloodClient"];
    NSMutableDictionary *args = [@{@"client_id":existing ?: dynamicClient,@"ext_agent_host_id":host,
        @"response_type":@"code",@"redirect_uri":uri,@"state":state,@"nonce":nonce,
        @"scope":@"openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
        @"resource":resource,@"code_challenge_method":@"S256",
        @"code_challenge":base64url([NSData dataWithBytes:hash length:sizeof hash])} mutableCopy];
    if (!existing) args[@"agent_name_hint"] = @"Traces Blood";
    NSURL *url = [NSURL URLWithString:[NSString stringWithFormat:@"%@/api/accounts/authorize?%@",issuer,query(args)]];
    if (![NSWorkspace.sharedWorkspace openURL:url]) { close(listener); return; }
    status = 1;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0), ^{
        NSDictionary *params = readCallback(listener,state,existing);
        close(listener);
        dispatch_async(dispatch_get_main_queue(), ^{
            if (attempt != generation) return;
            if (!params) { status = -1; return; }
            NSString *client = params[@"client_id"];
            NSDictionary *form = @{@"grant_type":@"authorization_code",@"client_id":client,@"code":params[@"code"],
                @"code_verifier":verifier,@"resource":resource,@"redirect_uri":uri};
            requestJSON(@"/api/accounts/oauth/token",form,attempt,^(NSDictionary *tokens) {
                requestJSON(@"/.well-known/jwks.json",nil,attempt,^(NSDictionary *jwks) {
                    NSArray *scopes = [string(tokens[@"scope"]) componentsSeparatedByString:@" "];
                    if (!validToken(string(tokens[@"id_token"]),jwks,client,nonce) || ![scopes containsObject:plan] ||
                        ![scopes containsObject:@"resource.invoke"] || !string(tokens[@"access_token"]).length ||
                        ![tokens[@"expires_in"] isKindOfClass:NSNumber.class] || [tokens[@"expires_in"] doubleValue] <= 0) {
                        status = -1; return;
                    }
                    [prefs setObject:client forKey:@"TracesBloodClient"];
                    NSDictionary *claims = object(decode([tokens[@"id_token"] componentsSeparatedByString:@"."][1]));
                    activateSession(sessionRecord(tokens,client,string(claims[@"sub"]),string(claims[@"email"]),nil));
                });
            });
        });
    });
}

void traces_login(void) { loginWithRegistration(NO); }
void traces_add_account(void) { loginWithRegistration(YES); }
uint64_t traces_session_count(void) { return sessions.count; }

int32_t traces_account(void) {
    if (status == 2 && expiration.timeIntervalSinceNow <= 0) renewSession();
    return status;
}
uint64_t traces_token_size(void) { return traces_account() == 2 ? bearer.length : 0; }
void traces_token(uint8_t *out, uint64_t size) {
    if (size && size == traces_token_size()) [bearer getBytes:out length:size];
}

#import "platform.h"

// Called only by the explicit API key action. Never display a stored key.
int32_t traces_edit_key(uint64_t provider) {
    NSDictionary *query = providerQuery(provider);
    if (!query) return -1;
    NSAlert *alert = [NSAlert new];
    alert.messageText = [NSString stringWithFormat:@"%@ API key",query[(__bridge id)kSecAttrAccount]];
    alert.informativeText = @"Save in the macOS Keychain. A configured environment key takes precedence.";
    NSSecureTextField *field = [[NSSecureTextField alloc] initWithFrame:NSMakeRect(0,0,320,26)];
    field.placeholderString = @"New API key";
    alert.accessoryView = field;
    [alert addButtonWithTitle:@"Save"];
    [alert addButtonWithTitle:@"Cancel"];
    [alert addButtonWithTitle:@"Remove stored key"];
    alert.window.initialFirstResponder = field;
    NSModalResponse choice = [alert runModal];
    if (choice == NSAlertThirdButtonReturn) {
        OSStatus code = SecItemDelete((__bridge CFDictionaryRef)query);
        return code == errSecSuccess || code == errSecItemNotFound ? 2 : -1;
    }
    if (choice != NSAlertFirstButtonReturn) return 0;
    NSString *value = [field.stringValue stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (!value.length || [value rangeOfCharacterFromSet:NSCharacterSet.controlCharacterSet].location != NSNotFound) return -1;
    NSDictionary *update = @{(__bridge id)kSecValueData:[value dataUsingEncoding:NSUTF8StringEncoding]};
    OSStatus code = SecItemUpdate((__bridge CFDictionaryRef)query, (__bridge CFDictionaryRef)update);
    if (code == errSecItemNotFound) {
        NSMutableDictionary *item = [query mutableCopy];
        [item addEntriesFromDictionary:update];
        code = SecItemAdd((__bridge CFDictionaryRef)item, NULL);
    }
    return code == errSecSuccess ? 1 : -1;
}

static NSData *platformResult;
uint64_t traces_load_key(uint64_t provider) {
    platformResult = [storedProviderKey(provider) dataUsingEncoding:NSUTF8StringEncoding];
    return platformResult.length;
}

static NSData *spellResult(NSString *text, NSRange range, NSArray *guesses) {
    if (range.location == NSNotFound) return nil;
    NSUInteger start = [[text substringToIndex:range.location] lengthOfBytesUsingEncoding:NSUTF8StringEncoding];
    NSUInteger end = [[text substringToIndex:NSMaxRange(range)] lengthOfBytesUsingEncoding:NSUTF8StringEncoding];
    return [NSJSONSerialization dataWithJSONObject:@{@"start":@(start),@"end":@(end),@"guesses":guesses ?: @[]} options:0 error:nil];
}
uint64_t traces_spell(const uint8_t *bytes, uint64_t length, uint64_t offset) {
    platformResult = nil;
    if (offset > length || !length) return 0;
    NSString *text = [[NSString alloc] initWithBytes:bytes length:length encoding:NSUTF8StringEncoding];
    NSString *prefix = [[NSString alloc] initWithBytes:bytes length:offset encoding:NSUTF8StringEncoding];
    if (!text || !prefix) return 0;
    NSSpellChecker *checker = NSSpellChecker.sharedSpellChecker;
    NSRange range = [checker checkSpellingOfString:text startingAt:prefix.length language:nil wrap:YES inSpellDocumentWithTag:0 wordCount:NULL];
    if (range.location == NSNotFound) return 0;
    NSArray *words = [checker guessesForWordRange:range inString:text language:nil inSpellDocumentWithTag:0];
    platformResult = spellResult(text, range, words);
    return platformResult.length;
}
void traces_platform_read(uint8_t *dest, uint64_t length) {
    if (length == platformResult.length) [platformResult getBytes:dest length:length];
    platformResult = nil;
}
