#import <AppKit/AppKit.h>
#import <Security/Security.h>

static NSDictionary *providerQuery(uint64_t provider) {
    NSArray *names = @[@"", @"OpenAI", @"Anthropic", @"Google", @"xAI"];
    if (!provider || provider >= names.count) return nil;
    return @{(__bridge id)kSecClass: (__bridge id)kSecClassGenericPassword,
             (__bridge id)kSecAttrService: @"Traces Blood provider keys",
             (__bridge id)kSecAttrAccount: names[provider]};
}

static NSString *storedProviderKey(uint64_t provider) {
    NSMutableDictionary *query = [providerQuery(provider) mutableCopy];
    if (!query) return nil;
    query[(__bridge id)kSecReturnData] = @YES;
    CFTypeRef result = NULL;
    if (SecItemCopyMatching((__bridge CFDictionaryRef)query, &result) != errSecSuccess) return nil;
    return [[NSString alloc] initWithData:CFBridgingRelease(result) encoding:NSUTF8StringEncoding];
}
