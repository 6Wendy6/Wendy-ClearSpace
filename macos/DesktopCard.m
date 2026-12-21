#import "DesktopCard.h"

static NSString *const SavedPosition = @"DesktopCardOrigin";
static NSString *const Hidden = @"DesktopCardHidden";
static const CGFloat Side = 164;
static NSString *const WarningKey = @"DiskCareFreeSpaceHundredthsGB";
double SpaceWarningGB(void) {
 NSInteger n=[NSUserDefaults.standardUserDefaults integerForKey:WarningKey];
 return n>0?n/100.0:80.0;
}
BOOL SaveSpaceWarning(NSString *input, double totalBytes) {
 if(![input isKindOfClass:NSString.class] || !isfinite(totalBytes) || totalBytes<=0 || input.length>16)return NO;
 NSPredicate *valid=[NSPredicate predicateWithFormat:@"SELF MATCHES %@",@"[0-9]{1,10}([.][0-9]{1,2})?"];
 if(![valid evaluateWithObject:input])return NO;
 long long hundredths=llround(input.doubleValue*100);
 if(hundredths<=0 || hundredths>floor(totalBytes/1e7))return NO;
 [NSUserDefaults.standardUserDefaults setInteger:hundredths forKey:WarningKey];
 return YES;
}

static NSColor *Blue(CGFloat r,CGFloat g,CGFloat b,CGFloat a) {
 return [NSColor colorWithSRGBRed:r/255 green:g/255 blue:b/255 alpha:a];
}
static NSRect Fit(NSRect card, NSRect area) {
 card.origin.x=round(MAX(NSMinX(area),MIN(NSMaxX(area)-NSWidth(card),NSMinX(card))));
 card.origin.y=round(MAX(NSMinY(area),MIN(NSMaxY(area)-NSHeight(card),NSMinY(card))));
 return card;
}
static NSRect FirstSlot(NSRect area,NSArray<NSValue *> *tiles,CGFloat side) {
 // Use the same inset and gutter as adjacent small desktop widgets.
 CGFloat stride=side+16;
 for(CGFloat y=NSMaxY(area)-16-side;y>=NSMinY(area);y-=stride){
  for(CGFloat x=NSMinX(area)+16;x+side<=NSMaxX(area);x+=stride){
   NSRect slot=NSMakeRect(x,y,side,side);
   BOOL free=YES;
   for(NSValue *tile in tiles)if(NSIntersectsRect(slot,tile.rectValue)){free=NO;break;}
   if(free)return slot;
  }
 }
 return Fit(NSMakeRect(NSMinX(area)+16,NSMinY(area)+16,side,side),area);
}
static NSRect DesktopSlot(void) {
 NSScreen *screen=NSScreen.screens.firstObject;
 NSMutableArray *tiles=[NSMutableArray array];
 CGFloat side=Side;
 // Window geometry only. Never capture pixels or inspect window titles.
 NSArray *windows=CFBridgingRelease(CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly,kCGNullWindowID));
 for(NSDictionary *meta in windows){
  NSInteger layer=[meta[(id)kCGWindowLayer] integerValue];
  if(layer!=kCGDesktopIconWindowLevel+2 || [meta[(id)kCGWindowOwnerPID] intValue]==getpid())continue;
  CGRect frame;
  if(!CGRectMakeWithDictionaryRepresentation((__bridge CFDictionaryRef)meta[(id)kCGWindowBounds],&frame))continue;
  frame.origin.y=NSMaxY(screen.frame)-CGRectGetMaxY(frame);
  if(!NSIntersectsRect(frame,screen.frame)||frame.size.width<110||frame.size.height<110)continue;
  if(fabs(frame.size.width-frame.size.height)<1&&frame.size.width>=145&&frame.size.width<=240)side=frame.size.width-16;
  [tiles addObject:[NSValue valueWithRect:frame]];
 }
 return FirstSlot(screen.visibleFrame,tiles,side);
}

@interface MeterView:NSView
@property(nonatomic,strong) NSDictionary *disk;
@property(nonatomic) NSPoint anchor;
@property(nonatomic) NSPoint original;
@property(nonatomic) BOOL moved;
@end

@interface DesktopCard ()
- (void)showManager:(id)sender;
- (void)refreshNow:(id)sender;
@end

@implementation MeterView
- (BOOL)isFlipped {return YES;}
- (BOOL)acceptsFirstMouse:(NSEvent *)event {return YES;}
- (BOOL)mouseDownCanMoveWindow {return NO;}
- (void)mouseDown:(NSEvent *)event {
 self.anchor=NSEvent.mouseLocation;self.original=self.window.frame.origin;self.moved=NO;
}
- (void)mouseDragged:(NSEvent *)event {
 NSPoint p=NSEvent.mouseLocation;
 CGFloat dx=p.x-self.anchor.x,dy=p.y-self.anchor.y;
 if(!self.moved && hypot(dx,dy)<4)return;
 self.moved=YES;
 NSRect f=self.window.frame;f.origin=NSMakePoint(self.original.x+dx,self.original.y+dy);
 for(NSScreen *s in NSScreen.screens)if(NSPointInRect(p,s.frame)){
  [self.window setFrameOrigin:Fit(f,s.visibleFrame).origin];break;
 }
}
- (void)mouseUp:(NSEvent *)event {
 if(self.moved)[NSUserDefaults.standardUserDefaults setObject:NSStringFromPoint(self.window.frame.origin) forKey:SavedPosition];
 else [(DesktopCard *)self.window showManager:nil];
}
- (BOOL)accessibilityPerformPress {[(DesktopCard *)self.window showManager:nil];return YES;}
- (void)resetCursorRects {[self addCursorRect:self.bounds cursor:NSCursor.pointingHandCursor];}
static CGFloat Width(NSString *s,NSFont *f){return [s sizeWithAttributes:@{NSFontAttributeName:f}].width;}
static void Label(NSString *s,CGFloat x,CGFloat y,NSFont *f,NSColor *c) {
 [s drawAtPoint:NSMakePoint(x,y) withAttributes:@{NSFontAttributeName:f,NSForegroundColorAttributeName:c}];
}
- (void)drawRect:(NSRect)dirty {
 [NSGraphicsContext saveGraphicsState];
 CGFloat scale=NSWidth(self.bounds)/Side;
 NSAffineTransform *tr=[NSAffineTransform transform];[tr scaleBy:scale];[tr concat];
 NSRect rect=NSMakeRect(.5,.5,163,163);
 NSBezierPath *shape=[NSBezierPath bezierPathWithRoundedRect:rect xRadius:32 yRadius:32];
 [shape addClip];
 NSGradient *gradient=[[NSGradient alloc] initWithColors:@[Blue(46,105,199,.95),Blue(21,94,182,.94),Blue(4,92,158,.96)]];
 [gradient drawInRect:rect angle:72];
 NSGradient *glow=[[NSGradient alloc] initWithStartingColor:Blue(100,198,255,.24) endingColor:Blue(105,186,252,0)];
 [glow drawFromCenter:NSMakePoint(0,0) radius:0 toCenter:NSMakePoint(0,0) radius:134 options:0];
 [Blue(205,233,255,.32) setStroke];shape.lineWidth=1;[shape stroke];
 NSColor *white=Blue(243,250,255,1),*soft=Blue(205,231,255,1);
 double total=[self.disk[@"total"] doubleValue]/1e9,free=[self.disk[@"free"] doubleValue]/1e9;
 BOOL valid=total>0&&free>=0&&free<=total;
 BOOL low=valid&&free<SpaceWarningGB();
 NSColor *accent=low?Blue(255,206,119,1):Blue(177,231,255,1);
 NSImage *drive=[NSImage imageWithSystemSymbolName:@"internaldrive.fill" accessibilityDescription:nil];
 NSImageSymbolConfiguration *tint=[NSImageSymbolConfiguration configurationWithPaletteColors:@[soft]];
 [[drive imageWithSymbolConfiguration:tint] drawInRect:NSMakeRect(17,18,19,18)];
 Label(@"可用空间",40,18,[NSFont systemFontOfSize:13 weight:NSFontWeightSemibold],soft);
 if(low){
  NSImage *warning=[NSImage imageWithSystemSymbolName:@"exclamationmark.triangle.fill" accessibilityDescription:nil];
  [[warning imageWithSymbolConfiguration:[NSImageSymbolConfiguration configurationWithPaletteColors:@[accent]]] drawInRect:NSMakeRect(128,18,17,17)];
 }
 NSString *value=valid?[NSString stringWithFormat:@"%.2f",free]:@"—";
 CGFloat pt=40;
 NSFont *big;
 do{big=[NSFont systemFontOfSize:pt-- weight:NSFontWeightMedium];}while(Width(value,big)>103&&pt>20);
 Label(value,16,90-big.ascender,big,low?accent:white);
 Label(@"GB",21+Width(value,big),76,[NSFont systemFontOfSize:15 weight:NSFontWeightSemibold],soft);
 double used=valid?1-free/total:0;
 NSRect track=NSMakeRect(17,105,130,8);
 [Blue(0,38,96,.4) setFill];[[NSBezierPath bezierPathWithRoundedRect:track xRadius:4 yRadius:4] fill];
 if(used>0){
  track.size.width*=used;
  NSBezierPath *bar=[NSBezierPath bezierPathWithRoundedRect:track xRadius:MIN(4,track.size.width/2) yRadius:4];
  [[[NSGradient alloc] initWithStartingColor:accent endingColor:low?Blue(255,164,80,1):white] drawInBezierPath:bar angle:0];
 }
 NSFont *small=[NSFont systemFontOfSize:11.5 weight:NSFontWeightMedium];
 if(valid && [self.disk[@"recentLoss"] doubleValue]>0){
  Label([NSString stringWithFormat:@"骤降 %.2f GB · 查看",[self.disk[@"recentLoss"] doubleValue]/1e9],17,124,small,Blue(255,218,147,1));
 }else if(valid){
  Label([NSString stringWithFormat:@"已用 %.0f%%",used*100],17,124,small,white);
  NSString *capacity=[NSString stringWithFormat:@"共 %.0f GB",total];
  Label(capacity,147-Width(capacity,small),124,small,soft);
 }else Label(self.disk?@"读取失败 · 右键刷新":@"正在读取…",17,124,small,soft);
 [NSGraphicsContext restoreGraphicsState];
}
@end

@implementation DesktopCard
- (instancetype)init {
 self=[super initWithContentRect:NSMakeRect(0,0,Side,Side) styleMask:NSWindowStyleMaskBorderless|NSWindowStyleMaskNonactivatingPanel backing:NSBackingStoreBuffered defer:NO];
 if(!self)return nil;
 self.title=@"空间管家 · 桌面卡片";self.releasedWhenClosed=NO;
 self.backgroundColor=NSColor.clearColor;self.opaque=NO;self.hasShadow=NO;
 self.hidesOnDeactivate=NO;self.canHide=NO;self.excludedFromWindowsMenu=YES;
 self.level=kCGDesktopIconWindowLevel+2;
 self.collectionBehavior=NSWindowCollectionBehaviorCanJoinAllSpaces|NSWindowCollectionBehaviorStationary|NSWindowCollectionBehaviorIgnoresCycle|NSWindowCollectionBehaviorFullScreenNone;
 MeterView *meter=[[MeterView alloc] initWithFrame:NSMakeRect(0,0,Side,Side)];
 self.contentView=meter;
 [meter setAccessibilityElement:YES];[meter setAccessibilityRole:NSAccessibilityButtonRole];
 [meter setAccessibilityLabel:@"空间管家"];
 NSMenu *menu=[[NSMenu alloc] initWithTitle:@"空间管家"];
 for(NSArray *a in @[@[@"打开空间管家",@"showManager:"],@[@"设置预警值…",@"changeWarning:"],@[@"立即刷新",@"refreshNow:"],@[@"恢复默认位置",@"resetPosition:"],@[@"隐藏桌面卡片",@"toggleCard:"]]){
  NSMenuItem *item=[menu addItemWithTitle:a[0] action:NSSelectorFromString(a[1]) keyEquivalent:@""];
  item.target=self;
 }
 meter.menu=menu;
 [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(screensChanged:) name:NSApplicationDidChangeScreenParametersNotification object:nil];
 return self;
}
- (BOOL)canBecomeKeyWindow{return NO;}
- (BOOL)canBecomeMainWindow{return NO;}
- (void)positionCard {
 NSString *saved=[NSUserDefaults.standardUserDefaults stringForKey:SavedPosition];
 NSRect f=DesktopSlot();
 if(saved){
  NSRect old={NSPointFromString(saved),f.size};
  for(NSScreen *s in NSScreen.screens)if(NSPointInRect(NSMakePoint(NSMidX(old),NSMidY(old)),s.frame)){f=Fit(old,s.visibleFrame);break;}
 }
 [self setFrame:f display:YES];
}
- (void)screensChanged:(NSNotification *)note {if(self.isVisible)[self positionCard];}
- (void)showCard {[self positionCard];[self orderFrontRegardless];}
- (void)showManager:(id)sender {if(self.openManager)self.openManager();}
- (void)refreshNow:(id)sender {if(self.refresh)self.refresh();}
- (void)changeWarning:(id)sender {if(self.editWarning)self.editWarning();}
- (void)redrawWarning {[self updateDisk:((MeterView *)self.contentView).disk];}
- (void)toggleCard:(id)sender {
 BOOL hide=self.isVisible;
 [NSUserDefaults.standardUserDefaults setBool:hide forKey:Hidden];
 if(hide)[self orderOut:nil];else{[self showCard];[self refreshNow:nil];}
}
- (void)resetPosition:(id)sender {
 [NSUserDefaults.standardUserDefaults removeObjectForKey:SavedPosition];
 [NSUserDefaults.standardUserDefaults setBool:NO forKey:Hidden];
 [self showCard];[self refreshNow:nil];
}
- (void)updateDisk:(NSDictionary *)disk {
 MeterView *meter=(MeterView *)self.contentView;
 meter.disk=disk?:@{};
 NSString *text=@"无法读取磁盘空间";
 if([disk[@"total"] doubleValue]>0){
  double available=[disk[@"free"] doubleValue]/1e9,total=[disk[@"total"] doubleValue]/1e9;
  double warning=SpaceWarningGB();
  text=[NSString stringWithFormat:@"可用 %.2f GB · 已用 %.2f GB · 总容量 %.2f GB\n预警值 %.2f GB%@\n%@ · %@",available,total-available,total,warning,available<warning?[NSString stringWithFormat:@" · 还差 %.2f GB",warning-available]:@"",disk[@"method"],disk[@"at"]];
 }
 meter.toolTip=[text stringByAppendingString:@"\n单击打开 · 拖动移位 · 右键管理"];
 [meter setAccessibilityValue:text];meter.needsDisplay=YES;
}
@end
