// Only explicitly remembered accounts are serialized. Keep the access grant
// and its rotated refresh grant in one Keychain item per subject.
static NSMutableSet<NSString *> *remembered;
static BOOL storageFailure;

#ifdef TRACES_PLATFORM_TEST
static NSString *testSessionService;
#define PLAN_SERVICE testSessionService
#else
#define PLAN_SERVICE @"Traces Blood ChatGPT sessions"
#endif

static NSMutableDictionary *planQuery(NSString *subject) {
    NSMutableDictionary *query = [@{(__bridge id)kSecClass:(__bridge id)kSecClassGenericPassword,
        (__bridge id)kSecAttrService:PLAN_SERVICE} mutableCopy];
    if (subject) query[(__bridge id)kSecAttrAccount] = subject;
    return query;
}

static NSData *encodeSession(NSDictionary *record) {
    return [NSPropertyListSerialization dataWithPropertyList:record format:NSPropertyListBinaryFormat_v1_0 options:0 error:nil];
}
static NSDictionary *decodeSession(NSData *data, NSString *subject) {
    if (![data isKindOfClass:NSData.class]) return nil;
    NSDictionary *record = [NSPropertyListSerialization propertyListWithData:data options:NSPropertyListImmutable format:NULL error:nil];
    if (![record isKindOfClass:NSDictionary.class] || !subject.length ||
        ![string(record[@"subject"]) isEqual:subject] || !string(record[@"client"]).length ||
        !string(record[@"label"]).length || !string(record[@"refresh"]) ||
        ![record[@"expires"] isKindOfClass:NSDate.class] ||
        ![record[@"access"] isKindOfClass:NSData.class] || ![record[@"access"] length]) return nil;
    return record;
}

static BOOL saveSession(NSDictionary *record) {
    NSString *subject = record[@"subject"];
    NSData *data = encodeSession(record);
    if (!subject.length || !data) return NO;
    NSMutableDictionary *query = planQuery(subject);
    NSDictionary *update = @{(__bridge id)kSecValueData:data};
    OSStatus code = SecItemUpdate((__bridge CFDictionaryRef)query,(__bridge CFDictionaryRef)update);
    if (code == errSecItemNotFound) {
        [query addEntriesFromDictionary:update];
        code = SecItemAdd((__bridge CFDictionaryRef)query,NULL);
    }
    return code == errSecSuccess;
}

static BOOL forgetSession(NSString *subject) {
    if (!subject.length) return NO;
    OSStatus code = SecItemDelete((__bridge CFDictionaryRef)planQuery(subject));
    if (code != errSecSuccess && code != errSecItemNotFound) return NO;
    [remembered removeObject:subject];
    return YES;
}

int32_t traces_remembered(void) {
    if (storageFailure) return -1;
    return activeSubject && [remembered containsObject:activeSubject] ? 1 : 0;
}

void traces_remember(void) {
    if (status != 2) return;
    if ([remembered containsObject:activeSubject]) {
        storageFailure = !forgetSession(activeSubject);
        return;
    }
    NSUInteger i = sessionIndex(activeSubject);
    storageFailure = i == NSNotFound || !saveSession(sessions[i]);
    if (!storageFailure) {
        if (!remembered) remembered = [NSMutableSet new];
        [remembered addObject:activeSubject];
    }
}

int32_t traces_restore_accounts(void) {
    if (status == 1 || status == 3) return 0;
    NSMutableDictionary *query = planQuery(nil);
    query[(__bridge id)kSecMatchLimit] = (__bridge id)kSecMatchLimitAll;
    query[(__bridge id)kSecReturnAttributes] = @YES;
    CFTypeRef result = NULL;
    OSStatus code = SecItemCopyMatching((__bridge CFDictionaryRef)query,&result);
    if (code != errSecSuccess) return 0;
    NSArray *items = CFBridgingRelease(result);
    if (!sessions) sessions = [NSMutableArray new];
    if (!remembered) remembered = [NSMutableSet new];
    int32_t count = 0;
    for (NSDictionary *item in items) {
        NSString *subject = string(item[(__bridge id)kSecAttrAccount]);
        if (!subject.length) continue;
        NSMutableDictionary *lookup = planQuery(subject);
        lookup[(__bridge id)kSecReturnData] = @YES;
        CFTypeRef bytes = NULL;
        OSStatus readStatus = SecItemCopyMatching((__bridge CFDictionaryRef)lookup,&bytes);
        if (readStatus != errSecSuccess) continue;
        NSDictionary *record = decodeSession(CFBridgingRelease(bytes),subject);
        if (!record) continue;
        NSUInteger i = sessionIndex(subject);
        // Loading the picker must never write credentials. A refresh in another
        // instance may have rotated this grant since the previous read.
        if (i == NSNotFound) [sessions addObject:record];
        else if (![sessions[i] isEqual:record]) {
            if ([subject isEqual:activeSubject]) continue;
            sessions[i] = record;
        }
        [remembered addObject:subject];
        count++;
    }
    return count;
}
