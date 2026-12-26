// Standalone cloud harness. Never compiled into Traces Blood.
#import "bridge.m"

int main(void) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        traces_show();
        if (!panel.view) return 1;
        __block BOOL sent = NO, done = NO, received = NO;
        NSDate *deadline = [NSDate dateWithTimeIntervalSinceNow:20];
        while (!done && deadline.timeIntervalSinceNow > 0) {
            [NSRunLoop.currentRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.05]];
            if (!sent && !panel.view.loading && panel.view.URL) {
                sent = YES;
                [panel.view callAsyncJavaScript:
                    @"if(typeof toggle !== 'function') throw Error('script unavailable');"
                     "const data = await send('search-notes','Demo');"
                     "return [data.count, document.querySelector('#tools').textContent,"
                     "typeof RTCPeerConnection, typeof navigator.mediaDevices?.getUserMedia];"
                    arguments:@{} inFrame:nil inContentWorld:WKContentWorld.pageWorld
                    completionHandler:^(id result, NSError *error) {
                        if (error || ![result[0] isEqual:@1]) {
                            NSLog(@"WebKit smoke failed %@", error);
                            exit(2);
                        }
                        NSLog(@"WebKit round trip OK %@", result);
                        done = YES;
                    }];
            }
            uint64_t n = traces_size();
            if (n) {
                NSMutableData *buffer = [NSMutableData dataWithLength:n];
                traces_read(buffer.mutableBytes, n);
                NSDictionary *request = [NSJSONSerialization JSONObjectWithData:buffer options:0 error:nil];
                if (![request[@"action"] isEqual:@"search-notes"] || ![request[@"value"] isEqual:@"Demo"]) return 3;
                received = YES;
                const uint8_t answer[] = "{\"count\":1}";
                traces_reply(answer, sizeof(answer)-1);
            }
        }
        [panel.window close];
        return done && received ? 0 : 4;
    }
}
