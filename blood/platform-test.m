// Run only in disposable macOS CI. The service ID never matches app records.
#define TRACES_PLATFORM_TEST 1
#import "account.m"
#include <assert.h>

int main(void) {
    @autoreleasepool {
        if (![NSProcessInfo.processInfo.environment[@"GITHUB_ACTIONS"] isEqual:@"true"]) return 2;
        testSessionService = [@"Traces-CI-" stringByAppendingString:NSUUID.UUID.UUIDString];
        NSDictionary *first = sessionRecord(@{@"access_token":@"fixture-a",@"refresh_token":@"old",
            @"expires_in":@3600},@"test-client",@"a",@"Synthetic",nil);
        NSDictionary *second = sessionRecord(@{@"access_token":@"fixture-b",@"refresh_token":@"new",
            @"expires_in":@3600},@"test-client",@"a",@"Synthetic",nil);
        activateSession(first);
        traces_remember();
        assert(traces_remembered() == 1);
        assert(saveSession(second));
        detachSession();
        assert(traces_restore_accounts() == 1);
        assert([sessions[0][@"refresh"] isEqual:@"new"]);
        sessions = nil;
        assert(traces_restore_accounts() == 1);
        assert([sessions[0][@"refresh"] isEqual:@"new"]);
        activateSession(sessions[0]);
        traces_logout();
        assert(!traces_restore_accounts());
        puts("Synthetic Keychain insert, rotation, restore and removal passed");

        [NSApplication sharedApplication];
        const char *text = "hello zzqxvvzzqq";
        uint64_t n = traces_spell((const uint8_t *)text,strlen(text),0);
        assert(n && n == platformResult.length);
        NSDictionary *hit = object(platformResult);
        assert([hit[@"start"] integerValue] == 6 && [hit[@"end"] integerValue] == strlen(text));
        puts("Native spelling check passed");
    }
}
