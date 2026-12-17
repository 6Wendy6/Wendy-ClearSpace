#import <Cocoa/Cocoa.h>

FOUNDATION_EXPORT double SpaceWarningGB(void);
FOUNDATION_EXPORT BOOL SaveSpaceWarning(NSString *input, double totalBytes);

// A desktop-level panel, separate from the browser window and the daily worker.
@interface DesktopCard : NSPanel
@property(nonatomic,copy) void (^openManager)(void);
@property(nonatomic,copy) void (^refresh)(void);
@property(nonatomic,copy) void (^editWarning)(void);
- (void)redrawWarning;
- (void)showCard;
- (void)toggleCard:(id)sender;
- (void)resetPosition:(id)sender;
- (void)updateDisk:(NSDictionary *)disk;
@end
