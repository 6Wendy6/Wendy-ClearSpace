#import <Cocoa/Cocoa.h>

// Only native scan results are indexed. Messages from WebKit supply an opaque ID.
@interface FileActions : NSObject
- (void)updateItems:(NSArray *)items;
- (void)trash:(NSString *)identifier verify:(NSDictionary *(^)(NSString *))verify reply:(void (^)(NSDictionary *))reply;
- (void)perform:(NSString *)action identifier:(NSString *)identifier
         window:(NSWindow *)window reply:(void (^)(NSDictionary *))reply;
@end
