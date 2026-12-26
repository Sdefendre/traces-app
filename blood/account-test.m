// Test-only in-memory key. No Keychain persistence, browser or network.
#import "account.m"
#include <assert.h>

static NSString *encoded(NSDictionary *value) {
    return base64url([NSJSONSerialization dataWithJSONObject:value options:0 error:nil]);
}

int main(void) {
    @autoreleasepool {
        assert(!providerQuery(0) && !providerQuery(8));
        assert(![providerQuery(1) isEqual:providerQuery(4)]);
        NSData *spelling = spellResult(@"🌱 café speeling",NSMakeRange(8,8),@[@"spelling"]);
        NSDictionary *span = [NSJSONSerialization JSONObjectWithData:spelling options:0 error:nil];
        assert([span[@"start"] unsignedIntegerValue] == 11 && [span[@"end"] unsignedIntegerValue] == 19);
        NSString *line = @"GET /auth/callback?code=fake&client_id=test&state=expected HTTP/1.1";
        assert(callback(line,@"expected",nil));
        assert(!callback(line,@"bad",nil));
        assert(!callback(line,@"expected",@"other"));
        assert(!callback(@"GET /auth/callback?code=x&state=y HTTP/1.1",@"y",nil));
        assert(!callback(@"GET /auth/callback?code=x&state=y&state=z HTTP/1.1",@"y",@"test"));
        assert(!callback(@"GET /auth/callback?error=access_denied&state=y HTTP/1.1",@"y",@"test"));
        assert(callback(@"GET /auth/callback?code=x&state=y HTTP/1.1",@"y",@"test"));
        NSDictionary *attrs = @{(__bridge id)kSecAttrKeyType:(__bridge id)kSecAttrKeyTypeRSA,
                                (__bridge id)kSecAttrKeySizeInBits:@2048};
        SecKeyRef key = SecKeyCreateRandomKey((__bridge CFDictionaryRef)attrs,NULL);
        assert(key);
        SecKeyRef pub = SecKeyCopyPublicKey(key);
        NSData *bytes = CFBridgingRelease(SecKeyCopyExternalRepresentation(pub,NULL));
        // PKCS#1 public representation for a 2048-bit modulus and exponent 65537.
        assert(bytes.length == 270);
        NSString *n = base64url([bytes subdataWithRange:NSMakeRange(9,256)]);
        NSDictionary *jwks = @{@"keys":@[@{@"kid":@"id",@"kty":@"RSA",@"n":n,@"e":@"AQAB"}]};
        NSString *header = encoded(@{@"kid":@"id",@"alg":@"RS256"});
        for (NSNumber *exp in @[@1,@(NSDate.date.timeIntervalSince1970+300)]) {
            NSString *claims = encoded(@{@"iss":issuer,@"aud":@"test",@"sub":@"user",@"nonce":@"nonce",@"exp":exp});
            NSString *unsignedText = [NSString stringWithFormat:@"%@.%@",header,claims];
            NSData *signature = CFBridgingRelease(SecKeyCreateSignature(key,kSecKeyAlgorithmRSASignatureMessagePKCS1v15SHA256,
                (__bridge CFDataRef)[unsignedText dataUsingEncoding:NSUTF8StringEncoding],NULL));
            NSString *jwt = [unsignedText stringByAppendingFormat:@".%@",base64url(signature)];
            assert(validToken(jwt,jwks,@"test",@"nonce") == (exp.doubleValue > 1));
            assert(!validToken(jwt,jwks,@"test",@"wrong"));
            assert(!validToken(jwt,jwks,@"wrong",@"nonce"));
            assert(!validToken([jwt stringByAppendingString:@"a"],jwks,@"test",@"nonce"));
        }
        CFRelease(pub);
        CFRelease(key);
        NSDictionary *first = @{@"access_token":@"synthetic", @"refresh_token":@"initial", @"expires_in":@3600};
        activateSession(sessionRecord(first,@"c1",@"a",@"One",nil));
        activateSession(sessionRecord(first,@"c2",@"b",@"Two",nil));
        assert(traces_session_count() == 2);
        NSDictionary *rotated = @{@"access_token":@"updated", @"refresh_token":@"rotated", @"expires_in":@3600};
        activateSession(sessionRecord(rotated,@"c1",@"a",@"One",@"initial"));
        assert([sessions[0][@"refresh"] isEqual:@"rotated"]);
        assert([sessions[1][@"refresh"] isEqual:@"initial"]);
        assert(!sessionRecord(@{@"access_token":@"invalid",@"expires_in":@30,@"scope":@"openid"},@"c",@"a",nil,nil));
        NSData *saved = encodeSession(sessions[0]);
        assert([decodeSession(saved,@"a")[@"refresh"] isEqual:@"rotated"]);
        assert(!decodeSession(saved,@"b"));
        assert(!decodeSession([NSData data],@"a"));
        assert(![planQuery(@"a") isEqual:providerQuery(1)]);
        traces_logout();
        assert(traces_session_count() == 1 && !bearer);
        puts("Synthetic account checks passed");
    }
}
