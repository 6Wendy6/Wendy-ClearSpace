#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <unistd.h>
#import "DesktopCard.h"
#import "FileActions.h"

static NSString *engine(void) {return [[NSBundle mainBundle] pathForResource:@"engine" ofType:@"py"];}
static NSDictionary *RunEngine(NSArray *args) {
  NSTask *task=[NSTask new]; task.executableURL=[NSURL fileURLWithPath:@"/usr/bin/python3"]; task.arguments=args;
  NSPipe *out=[NSPipe pipe]; task.standardOutput=out; task.standardError=[NSFileHandle fileHandleWithNullDevice];
  NSError *err=nil; id obj=nil;
  if ([task launchAndReturnError:&err]) {
   NSData *d=[out.fileHandleForReading readDataToEndOfFile]; [task waitUntilExit];
   if (d.length)obj=[NSJSONSerialization JSONObjectWithData:d options:0 error:&err];
  }
  if(![obj isKindOfClass:NSDictionary.class])obj=@{@"error":err.localizedDescription?:@"本地扫描未完成，请检查命令行工具与文件读取权限。"};
  return obj;
}
@interface Controller : NSObject <NSApplicationDelegate,WKScriptMessageHandler,WKNavigationDelegate>
@property(nonatomic,strong) NSWindow *window;
@property(nonatomic,strong) WKWebView *web;
@property(nonatomic,strong) FileActions *files;
@property(nonatomic,strong) NSURL *page;
@property(nonatomic,strong) DesktopCard *card;
@property(nonatomic,strong) NSTimer *meterTimer;
@property(nonatomic,assign) BOOL updating;
@property(nonatomic,strong) NSDictionary *lastMeter;
@property(nonatomic,assign) BOOL warningRequested;
@property(nonatomic,assign) double totalBytes;
@end
@implementation Controller
- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender {return !self.card.isVisible;}
- (void)openWindow:(id)sender {
 if(!self.web.URL&&!self.web.loading)[self.web loadFileURL:self.page allowingReadAccessToURL:self.page.URLByDeletingLastPathComponent];
 else if(!self.window.isVisible && !self.window.isMiniaturized && !self.web.loading && !self.warningRequested)
  [self.web evaluateJavaScript:@"window.reopenOverview?.()" completionHandler:nil];
 if(self.window.isMiniaturized)[self.window deminiaturize:nil];
 [NSApp unhide:nil];[self.window makeKeyAndOrderFront:nil];
 [NSApp activateIgnoringOtherApps:YES];[self refreshSpace:nil];
}
- (BOOL)applicationShouldHandleReopen:(NSApplication *)app hasVisibleWindows:(BOOL)visible {
 [self openWindow:nil];return NO;
}
- (void)refreshSpace:(id)sender {
 if(self.updating||(!self.card.isVisible&&!self.window.isVisible))return;
 self.updating=YES;
 dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY,0),^{
  NSDictionary *disk=RunEngine(@[@"-I",@"-B",engine(),@"monitor"]);
  dispatch_async(dispatch_get_main_queue(),^{
   self.updating=NO;
   if(disk[@"watch"])self.lastMeter=disk;
   if([disk[@"total"] doubleValue]>0)self.totalBytes=[disk[@"total"] doubleValue];
   [self.card updateDisk:disk];
   if(self.window.isVisible && [disk[@"total"] doubleValue]>0)
    [self.web callAsyncJavaScript:@"window.updateSpace?.(sample)" arguments:@{@"sample":disk} inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
  });
 });
}
- (BOOL)validateMenuItem:(NSMenuItem *)item {
 if(item.action==@selector(toggleCard:))item.title=self.card.isVisible?@"隐藏桌面卡片":@"显示桌面卡片";
 return YES;
}
- (void)editWarning:(id)sender {
 self.warningRequested=YES;
 [self openWindow:nil];
 [self.web callAsyncJavaScript:@"if(window.showWarning && window.warningReady){window.showWarning();return true}return false"
                     arguments:@{} inFrame:nil inContentWorld:WKContentWorld.pageWorld
             completionHandler:^(id value,NSError *error){if([value boolValue])self.warningRequested=NO;}];
}
- (void)toggleCard:(id)sender {[self.card toggleCard:nil];}
- (void)resetCard:(id)sender {[self.card resetPosition:nil];}
- (void)applicationDidFinishLaunching:(NSNotification *)note {
 NSMenu *menu=[[NSMenu alloc] initWithTitle:@""];
 NSMenuItem *top=[menu addItemWithTitle:@"" action:nil keyEquivalent:@""];
 NSMenu *appMenu=[[NSMenu alloc] initWithTitle:@"空间管家"];
 [appMenu addItemWithTitle:@"打开空间管家" action:@selector(openWindow:) keyEquivalent:@"1"].target=self;
 [appMenu addItemWithTitle:@"设置预警值…" action:@selector(editWarning:) keyEquivalent:@","].target=self;
 [appMenu addItemWithTitle:@"显示桌面卡片" action:@selector(toggleCard:) keyEquivalent:@""].target=self;
 [appMenu addItemWithTitle:@"恢复卡片默认位置" action:@selector(resetCard:) keyEquivalent:@""].target=self;
 [appMenu addItem:[NSMenuItem separatorItem]];
 [appMenu addItemWithTitle:@"隐藏空间管家" action:@selector(hide:) keyEquivalent:@"h"];
 [appMenu addItemWithTitle:@"关闭窗口" action:@selector(performClose:) keyEquivalent:@"w"];
 [appMenu addItemWithTitle:@"退出空间管家" action:@selector(terminate:) keyEquivalent:@"q"];
 top.submenu=appMenu;
 NSMenuItem *edit=[menu addItemWithTitle:@"编辑" action:nil keyEquivalent:@""];
 NSMenu *em=[[NSMenu alloc] initWithTitle:@"编辑"];
 [em addItemWithTitle:@"拷贝" action:@selector(copy:) keyEquivalent:@"c"];
 [em addItemWithTitle:@"粘贴" action:@selector(paste:) keyEquivalent:@"v"];
 [em addItemWithTitle:@"全选" action:@selector(selectAll:) keyEquivalent:@"a"];
 edit.submenu=em;
 NSApp.mainMenu=menu;
 NSTask *check=[NSTask new];check.executableURL=[NSURL fileURLWithPath:@"/usr/bin/xcode-select"];
 check.arguments=@[@"-p"];check.standardOutput=[NSFileHandle fileHandleWithNullDevice];check.standardError=[NSFileHandle fileHandleWithNullDevice];
 BOOL ready=[check launchAndReturnError:NULL];
 if(ready){[check waitUntilExit];ready=check.terminationStatus==0;}
 if(!ready){
  NSAlert *alert=[NSAlert new];alert.messageText=@"扫描需要 Apple 命令行工具";
  alert.informativeText=@"请先在终端执行 xcode-select --install，完成后重新打开空间管家。此次未扫描或清理文件。";
  [alert runModal];[NSApp terminate:nil];return;
 }
 NSRect screen=NSScreen.mainScreen.visibleFrame;
 self.window=[[NSWindow alloc] initWithContentRect:NSMakeRect(0,0,MIN(1100,screen.size.width-32),MIN(752,screen.size.height-64))
 styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskClosable|NSWindowStyleMaskMiniaturizable|NSWindowStyleMaskResizable backing:NSBackingStoreBuffered defer:NO];
 self.window.title=@"空间管家";
 self.window.releasedWhenClosed=NO;
 self.window.contentMinSize=NSMakeSize(850,560);
 [self.window center];
 WKWebViewConfiguration *cfg=[WKWebViewConfiguration new];
 cfg.websiteDataStore=[WKWebsiteDataStore nonPersistentDataStore];
 [cfg.userContentController addScriptMessageHandler:self name:@"care"];
 self.web=[[WKWebView alloc] initWithFrame:self.window.contentView.bounds configuration:cfg];
 self.files=[FileActions new];
 self.web.navigationDelegate=self;
 self.window.contentView=self.web;
 self.page=[[NSBundle mainBundle] URLForResource:@"index" withExtension:@"html"];
 self.card=[[DesktopCard alloc] init];
 __weak Controller *weakSelf=self;
 self.card.openManager=^{[weakSelf openWindow:nil];};
 self.card.editWarning=^{[weakSelf editWarning:nil];};
 self.card.refresh=^{[weakSelf refreshSpace:nil];};
 if(![NSUserDefaults.standardUserDefaults boolForKey:@"DesktopCardHidden"])[self.card showCard];
 self.meterTimer=[NSTimer scheduledTimerWithTimeInterval:60 repeats:YES block:^(NSTimer *t){[weakSelf refreshSpace:t];}];
 [NSWorkspace.sharedWorkspace.notificationCenter addObserver:self selector:@selector(refreshSpace:) name:NSWorkspaceDidWakeNotification object:nil];
 if(self.card.isVisible && [NSProcessInfo.processInfo.arguments containsObject:@"--desktop"])[self refreshSpace:nil];
 else [self openWindow:nil];
}
- (void)webView:(WKWebView *)view decidePolicyForNavigationAction:(WKNavigationAction *)a decisionHandler:(void (^)(WKNavigationActionPolicy))go {
 go([a.request.URL isEqual:self.page] && a.targetFrame.mainFrame ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}
- (void)userContentController:(WKUserContentController *)ctrl didReceiveScriptMessage:(WKScriptMessage *)msg {
 if (!msg.frameInfo.mainFrame || ![self.web.URL isEqual:self.page] || ![msg.body isKindOfClass:NSDictionary.class])return;
 NSDictionary *body=msg.body;
 NSString *op=body[@"op"];
 NSNumber *token=body[@"token"];
 if (![op isKindOfClass:NSString.class] || ![token isKindOfClass:NSNumber.class])return;
 if ([op isEqual:@"outputTrash"] && [body[@"arg"] isKindOfClass:NSString.class]) {
  [self.files trash:body[@"arg"] verify:^NSDictionary *(NSString *key){
   return RunEngine(@[@"-I",@"-B",engine(),@"verifyOutput",key]);
  } reply:^(NSDictionary *payload){
   void (^finish)(NSDictionary *)=^(NSDictionary *result){
    [self.web callAsyncJavaScript:@"window.receive(token, payload)" arguments:@{@"token":token,@"payload":result} inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
   };
   if (![payload[@"trashed"] boolValue]) {finish(payload);return;}
   // Only a successful native move can submit metadata. WebKit cannot write receipts.
   dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0),^{
    NSData *json=[NSJSONSerialization dataWithJSONObject:payload[@"entry"] options:0 error:NULL];
    NSString *entry=[[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
    NSDictionary *saved=RunEngine(@[@"-I",@"-B",engine(),@"recordTrash",entry?:@"{}"]);
    NSDictionary *result=saved[@"error"]?@{@"trashed":@YES,@"recordError":saved[@"error"]}:@{@"trashed":@YES,@"receipt":saved};
    dispatch_async(dispatch_get_main_queue(),^{finish(result);});
   });
  }];
  return;
 }
 if ([@[@"outputOpen",@"outputReveal",@"outputLarge",@"outputPreview",@"outputSave",@"outputFetch",@"outputThumb"] containsObject:op]) {
  [self.files perform:op identifier:body[@"arg"] window:self.window reply:^(NSDictionary *payload){
   [self.web callAsyncJavaScript:@"window.receive(token, payload)" arguments:@{@"token":token,@"payload":payload} inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
  }];
  return;
 }
 if ([op isEqual:@"saveWarning"]) {
  BOOL saved=SaveSpaceWarning(body[@"arg"],self.totalBytes);
  NSDictionary *payload=saved?@{@"warningGB":@(SpaceWarningGB())}:@{@"error":@"请输入大于 0 且不超过磁盘总容量的 GB 数值，最多两位小数。"};
  if(saved)[self.card redrawWarning];
  [self.web callAsyncJavaScript:@"window.receive(token, payload)" arguments:@{@"token":token,@"payload":payload} inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
  return;
 }
 if ([op isEqual:@"copyRules"]) {
  NSURL *url=[self.page.URLByDeletingLastPathComponent URLByAppendingPathComponent:@"HANDBOOK.md"];
  NSString *text=[NSString stringWithContentsOfURL:url encoding:NSUTF8StringEncoding error:nil];
  BOOL copied=NO;
  if (text.length) {
   [NSPasteboard.generalPasteboard clearContents];
   copied=[NSPasteboard.generalPasteboard setString:text forType:NSPasteboardTypeString];
  }
  [self.web callAsyncJavaScript:@"window.receive(token, payload)" arguments:@{@"token":token,@"payload":@{@"copied":@(copied)}} inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
  return;
 }
 if ([op isEqual:@"readme"]) {
  NSURL *guide=[self.page.URLByDeletingLastPathComponent URLByAppendingPathComponent:@"README.md"];
  [[NSWorkspace sharedWorkspace] activateFileViewerSelectingURLs:@[guide]];
  return;
 }
 if ([op isEqual:@"finder"]) {
  NSString *p=body[@"arg"];
  if (![p isKindOfClass:NSString.class] || ![p.stringByResolvingSymlinksInPath hasPrefix:[NSHomeDirectory() stringByAppendingString:@"/"]])return;
  [[NSWorkspace sharedWorkspace] activateFileViewerSelectingURLs:@[[NSURL fileURLWithPath:p]]];
  return;
 }
 if (![@[@"agent",@"investigate",@"investigateScan",@"reports",@"reportsOn",@"reportsOff",@"status",@"outputs",@"outputPref",@"addRoot",@"dropRoot",@"finishIntro",@"handbook",@"disk",@"usage",@"projects",@"policy",@"plan",@"scan",@"clean",@"enable",@"disable"] containsObject:op])return;
 NSMutableArray *args=[@[@"-I",@"-B",engine(),op] mutableCopy];
 if ([op isEqual:@"addRoot"]) {
  NSOpenPanel *panel=[NSOpenPanel openPanel];
  panel.canChooseDirectories=YES;panel.canChooseFiles=NO;panel.canCreateDirectories=NO;
  panel.allowsMultipleSelection=NO;panel.resolvesAliases=NO;panel.prompt=@"添加开发目录";
  panel.directoryURL=[NSURL fileURLWithPath:NSHomeDirectory() isDirectory:YES];
  if ([panel runModal]!=NSModalResponseOK || !panel.URL.path) {
   [self.web callAsyncJavaScript:@"window.receive(token, payload)" arguments:@{@"token":token,@"payload":@{@"cancelled":@YES}} inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
   return;
  }
  [args addObject:panel.URL.path];
 }
 if ([op isEqual:@"dropRoot"]) {
  if (![body[@"arg"] isKindOfClass:NSString.class])return;
  [args addObject:body[@"arg"]];
 }
 if ([op isEqual:@"agent"] || [op isEqual:@"investigate"] || [op isEqual:@"investigateScan"] || [op isEqual:@"outputPref"] || [op isEqual:@"clean"] || [op isEqual:@"policy"]) {
  if (![body[@"arg"] isKindOfClass:NSArray.class])return;
  NSData *d=[NSJSONSerialization dataWithJSONObject:body[@"arg"] options:0 error:NULL];
  [args addObject:[[NSString alloc] initWithData:d encoding:NSUTF8StringEncoding]];
 }
 dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY,0),^{
  NSDictionary *obj=RunEngine(args);
  dispatch_async(dispatch_get_main_queue(),^{
   if([op isEqual:@"outputs"] || ([op isEqual:@"agent"] && [body[@"arg"][0] isEqual:@"find"]))[self.files updateItems:obj[@"items"]];
   if([op isEqual:@"clean"])[self refreshSpace:nil];
   if([obj[@"disk"] isKindOfClass:NSDictionary.class]){
    self.totalBytes=[obj[@"disk"][@"total"] doubleValue];
    NSMutableDictionary *meter=[obj[@"disk"] mutableCopy];
    if(self.lastMeter[@"recentLoss"] && [meter[@"free"] doubleValue]<=[self.lastMeter[@"free"] doubleValue]+1e8)
     meter[@"recentLoss"]=self.lastMeter[@"recentLoss"];
    [self.card updateDisk:meter];
   }
   NSMutableDictionary *payload=[obj mutableCopy];
   if([op isEqual:@"status"]){
    if(self.lastMeter[@"watch"])payload[@"watch"]=self.lastMeter[@"watch"];
    payload[@"warningGB"]=@(SpaceWarningGB());
    payload[@"warningRequested"]=@(self.warningRequested);
    self.warningRequested=NO;
   }
   [self.web callAsyncJavaScript:@"window.receive(token, payload)" arguments:@{@"token":token,@"payload":payload} inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
  });
 });
}
@end
int main(int argc,const char **argv) {
 @autoreleasepool {
  if (argc==2 && !strcmp(argv[1],"--report")) {
   execl("/usr/bin/python3","python3","-I","-B",engine().fileSystemRepresentation,"reportTick",NULL);return 1;
  }
  if (argc==2 && !strcmp(argv[1],"--daily")) {
   execl("/usr/bin/python3","python3","-I","-B",engine().fileSystemRepresentation,"daily",NULL);return 1;
  }
  [NSApplication sharedApplication];[NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
  Controller *delegate=[Controller new];NSApp.delegate=delegate;[NSApp run];
 }
 return 0;
}
