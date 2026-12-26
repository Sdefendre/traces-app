// Native session state stays on the main thread. Never expose refresh tokens to the UI.
static NSMutableArray<NSDictionary *> *sessions;
static NSString *activeSubject;

static NSDictionary *sessionRecord(NSDictionary *tokens, NSString *client, NSString *subject,
                                   NSString *label, NSString *previousRefresh) {
    if (!client.length || !subject.length || !string(tokens[@"access_token"]).length ||
        ![tokens[@"expires_in"] isKindOfClass:NSNumber.class] || [tokens[@"expires_in"] doubleValue] <= 0) return nil;
    if (tokens[@"scope"]) {
        NSArray *scopes = [string(tokens[@"scope"]) componentsSeparatedByString:@" "];
        if (![scopes containsObject:plan] || ![scopes containsObject:@"resource.invoke"]) return nil;
    }
    NSString *refresh = string(tokens[@"refresh_token"]);
    return @{@"client":client, @"subject":subject, @"label":label.length ? label : subject,
             @"access":[tokens[@"access_token"] dataUsingEncoding:NSUTF8StringEncoding],
             @"expires":[NSDate dateWithTimeIntervalSinceNow:[tokens[@"expires_in"] doubleValue]],
             @"refresh":refresh.length ? refresh : (previousRefresh ?: @"")};
}

static NSUInteger sessionIndex(NSString *subject) {
    for (NSUInteger i=0; i<sessions.count; ++i)
        if ([sessions[i][@"subject"] isEqual:subject]) return i;
    return NSNotFound;
}

#import "session_store.h"

static void activateSession(NSDictionary *record) {
    if (!record) { status = -1; return; }
    if (!sessions) sessions = [NSMutableArray new];
    activeSubject = record[@"subject"];
    NSUInteger i = sessionIndex(activeSubject);
    if (i == NSNotFound) [sessions addObject:record];
    else sessions[i] = record;
    bearer = record[@"access"];
    expiration = record[@"expires"];
    status = 2;
    if ([remembered containsObject:activeSubject]) storageFailure = !saveSession(record);
}

static void detachSession(void) {
    generation++;
    activeSubject = nil;
    bearer = nil;
    expiration = nil;
    status = 0;
}

static void renewSession(void) {
    NSUInteger i = sessionIndex(activeSubject);
    if (i == NSNotFound) { detachSession(); return; }
    NSDictionary *record = sessions[i];
    NSString *refresh = record[@"refresh"];
    if (!refresh.length) { detachSession(); return; }
    status = 3;
    bearer = nil;
    NSDictionary *form = @{@"grant_type":@"refresh_token", @"client_id":record[@"client"],
                           @"refresh_token":refresh, @"resource":resource};
    requestJSON(@"/api/accounts/oauth/token",form,++generation,^(NSDictionary *tokens) {
        activateSession(sessionRecord(tokens,record[@"client"],record[@"subject"],record[@"label"],refresh));
    });
}

void traces_switch_account(void) {
    if (status == 1 || status == 3 || !sessions.count) return;
    NSAlert *alert = [NSAlert new];
    alert.messageText = @"ChatGPT account";
    NSPopUpButton *list = [[NSPopUpButton alloc] initWithFrame:NSMakeRect(0,0,320,30) pullsDown:NO];
    for (NSDictionary *record in sessions) {
        [list addItemWithTitle:[NSString stringWithFormat:@"%ld · %@",(long)list.numberOfItems+1,record[@"label"]]];
    }
    alert.accessoryView = list;
    [alert addButtonWithTitle:@"Switch"];
    [alert addButtonWithTitle:@"Cancel"];
    if ([alert runModal] != NSAlertFirstButtonReturn || list.indexOfSelectedItem < 0) return;
    detachSession();
    activateSession(sessions[list.indexOfSelectedItem]);
}
