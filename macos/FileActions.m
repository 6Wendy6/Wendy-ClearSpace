#import "FileActions.h"
#import <QuickLookUI/QuickLookUI.h>
#import <copyfile.h>
#import <ImageIO/ImageIO.h>
#import <fcntl.h>
#import <sys/stat.h>
#import <unistd.h>

static NSString *const changed=@"文件已变更、移动或不再可用，请刷新文件列表。";

static BOOL matches(NSDictionary *row, struct stat s) {
    NSString *fingerprint=[NSString stringWithFormat:@"%u:%llu:%lld:%lld:%lld",
        (unsigned)s.st_dev,(unsigned long long)s.st_ino,(long long)s.st_size,
        (long long)s.st_mtimespec.tv_sec*1000000000+s.st_mtimespec.tv_nsec,
        (long long)s.st_ctimespec.tv_sec*1000000000+s.st_ctimespec.tv_nsec];
    return S_ISREG(s.st_mode) && s.st_nlink==1 && s.st_uid==getuid()
        && [row[@"fingerprint"] isEqual:fingerprint];
}

static BOOL validate(NSDictionary *row, BOOL viewer) {
    NSString *path=row[@"path"];
    if (![path isKindOfClass:NSString.class] || ![path hasPrefix:[NSHomeDirectory() stringByAppendingString:@"/"]]
        || ![path.lastPathComponent isEqual:row[@"name"]]) return NO;
    // Check each component, including parents. Never traverse a redirected folder.
    struct stat s;
    for (NSString *p=path; ![p isEqual:NSHomeDirectory()]; p=p.stringByDeletingLastPathComponent) {
        if (p.length<2 || [p.lastPathComponent isEqual:@".."] || [p.lastPathComponent isEqual:@"."]
            || lstat(p.fileSystemRepresentation,&s) || S_ISLNK(s.st_mode)) return NO;
        if ([p isEqual:path] && !matches(row,s)) {
            // LaunchServices writes lastuseddate. For viewing only, accept a metadata
            // change on the same inode with identical birth time, size and mtime.
            if (!viewer || !row[@"birth"] || ![row[@"birth"] isEqual:@(s.st_birthtimespec.tv_sec)]) return NO;
            NSString *content=[NSString stringWithFormat:@"%u:%llu:%lld:%lld:",
                (unsigned)s.st_dev,(unsigned long long)s.st_ino,(long long)s.st_size,
                (long long)s.st_mtimespec.tv_sec*1000000000+s.st_mtimespec.tv_nsec];
            if (!S_ISREG(s.st_mode) || s.st_nlink!=1 || s.st_uid!=getuid() ||
                ![row[@"fingerprint"] hasPrefix:content]) return NO;
        }
    }
    return YES;
}

static BOOL valid(NSDictionary *row) { return validate(row, NO); }

// Keep the source open, refuse replacement, and only remove a partial copy we created.
static NSString *copyOutput(NSDictionary *row, NSURL *url) {
    NSString *path=row[@"path"];
    if (!valid(row) || [row[@"offline"] boolValue]) return changed;
    if (!url.isFileURL || ![url.pathExtension.lowercaseString isEqual:path.pathExtension.lowercaseString])
        return @"请选择与原文件相同的扩展名。";
    int source=open(path.fileSystemRepresentation,O_RDONLY|O_NOFOLLOW|O_NONBLOCK|O_CLOEXEC);
    struct stat s,created,current;
    if (source<0) return @"无法读取原文件，请检查访问权限。";
    if (fstat(source,&s) || !matches(row,s)) {close(source);return changed;}
    int target=open(url.fileSystemRepresentation,O_WRONLY|O_CREAT|O_EXCL|O_CLOEXEC|O_NOFOLLOW,0600);
    if (target<0) {
        BOOL exists=errno==EEXIST;
        close(source);
        return exists?@"目标文件已存在，请换一个文件名。":@"无法写入，请检查目标文件夹权限。";
    }
    BOOL known=fstat(target,&created)==0;
    BOOL ok=known && !fcopyfile(source,target,NULL,COPYFILE_DATA|COPYFILE_XATTR)
        && !fstat(source,&s) && matches(row,s) && !fstat(target,&current) && current.st_size==s.st_size;
    if (close(target)) ok=NO;
    close(source);
    if (!ok && known && !lstat(url.fileSystemRepresentation,&current)
        && current.st_dev==created.st_dev && current.st_ino==created.st_ino) unlink(url.fileSystemRepresentation);
    return ok?nil:@"保存失败，请检查剩余空间或刷新文件后重试。";
}

// Decode a small first-frame preview locally. Only accept a file from the last scan.
static NSDictionary *thumbnail(NSDictionary *row, BOOL large) {
    NSDictionary *skip=@{@"error":@"无法生成缩略图，请使用快速查看。"};
    if (![row[@"type"] isEqual:@"图片"] || [row[@"offline"] boolValue] || !valid(row)) return skip;
    int fd=open([row[@"path"] fileSystemRepresentation],O_RDONLY|O_NOFOLLOW|O_CLOEXEC|O_NONBLOCK);
    if (fd<0) return skip;
    NSFileHandle *file=[[NSFileHandle alloc] initWithFileDescriptor:fd closeOnDealloc:YES];
    struct stat before,after;
    if (fstat(fd,&before) || !matches(row,before) || before.st_size<=0 || before.st_size>32*1024*1024) return skip;
    NSData *raw=[file readDataUpToLength:(NSUInteger)before.st_size error:nil];
    if (raw.length!=before.st_size || fstat(fd,&after) || !matches(row,after)) return skip;
    CGImageSourceRef source=CGImageSourceCreateWithData((__bridge CFDataRef)raw,NULL);
    if (!source) return skip;
    NSDictionary *props=CFBridgingRelease(CGImageSourceCopyPropertiesAtIndex(source,0,NULL));
    double pixels=[props[(__bridge NSString *)kCGImagePropertyPixelWidth] doubleValue]*
                  [props[(__bridge NSString *)kCGImagePropertyPixelHeight] doubleValue];
    NSDictionary *opts=@{(__bridge NSString *)kCGImageSourceCreateThumbnailFromImageAlways:@YES,
                         (__bridge NSString *)kCGImageSourceCreateThumbnailWithTransform:@YES,
                         (__bridge NSString *)kCGImageSourceThumbnailMaxPixelSize:(large?@1280:@144)};
    CGImageRef image=pixels>0 && pixels<=48000000 ?
        CGImageSourceCreateThumbnailAtIndex(source,0,(__bridge CFDictionaryRef)opts):NULL;
    CFRelease(source);
    if (!image) return skip;
    NSBitmapImageRep *rep=[[NSBitmapImageRep alloc] initWithCGImage:image];
    CGImageRelease(image);
    NSData *png=[rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
    if (!png || !valid(row)) return skip;
    BOOL accessed=before.st_atimespec.tv_sec!=after.st_atimespec.tv_sec ||
                  before.st_atimespec.tv_nsec!=after.st_atimespec.tv_nsec;
    return @{@"png":[png base64EncodedStringWithOptions:0],@"accessed":@(accessed)};
}

@interface FileActions ()
@property(nonatomic,copy) NSDictionary *index;
@property(nonatomic,strong) NSPanel *preview;
@end

@implementation FileActions
- (void)updateItems:(NSArray *)items {
    NSMutableDictionary *index=self.index.count<10000?[self.index mutableCopy]:nil;
    if (!index) index=[NSMutableDictionary dictionary];
    for (NSDictionary *row in items) if (row[@"id"] && row[@"fingerprint"]) index[row[@"id"]]=row;
    self.index=index;
}
- (void)trash:(NSString *)identifier verify:(NSDictionary *(^)(NSString *))verify reply:(void (^)(NSDictionary *))reply {
    NSDictionary *row=self.index[identifier];
    if (!row || !valid(row) || [row[@"manualBlock"] length] || !row[@"manualID"]) {
        reply(@{@"error":changed});return;
    }
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0),^{
        NSDictionary *fresh=verify(row[@"manualID"]);
        if (fresh[@"error"]) {dispatch_async(dispatch_get_main_queue(),^{reply(fresh);});return;}
        dispatch_async(dispatch_get_main_queue(),^{
            if (![self.index[identifier][@"fingerprint"] isEqual:row[@"fingerprint"]] || ![fresh[@"manualID"] isEqual:row[@"manualID"]] ||
                ![fresh[@"path"] isEqual:row[@"path"]] || [fresh[@"manualBlock"] length] || !valid(row)) {
                reply(@{@"error":changed});return;
            }
            NSError *error=nil;
            BOOL moved=[NSFileManager.defaultManager trashItemAtURL:[NSURL fileURLWithPath:row[@"path"]]
                                      resultingItemURL:nil error:&error];
            if (moved) reply(@{@"trashed":@YES,@"entry":@{@"path":row[@"path"],@"size":row[@"size"],@"type":row[@"type"]}});
            else reply(@{@"error":error.localizedDescription?:@"无法移入废纸篓，未尝试永久删除。"});
        });
    });
}
- (void)closePreview:(id)sender { [self.preview.sheetParent endSheet:self.preview]; }
- (void)perform:(NSString *)action identifier:(NSString *)identifier
         window:(NSWindow *)window reply:(void (^)(NSDictionary *))reply {
    NSDictionary *row=[identifier isKindOfClass:NSString.class]?self.index[identifier]:nil;
    BOOL viewer=[@[@"outputOpen",@"outputReveal",@"outputPreview"] containsObject:action];
    if (!row || !validate(row,viewer)) {reply(@{@"error":changed});return;}
    if ([action isEqual:@"outputThumb"] || [action isEqual:@"outputLarge"]) {
        static dispatch_queue_t queue;
        static dispatch_once_t once;
        dispatch_once(&once,^{queue=dispatch_queue_create("local.diskcare.thumbnails",DISPATCH_QUEUE_SERIAL);});
        dispatch_async(queue,^{@autoreleasepool {
            NSDictionary *result=thumbnail(row,[action isEqual:@"outputLarge"]);
            dispatch_async(dispatch_get_main_queue(),^{reply(result);});
        }});
        return;
    }
    NSURL *url=[NSURL fileURLWithPath:row[@"path"]];
    if ([action isEqual:@"outputReveal"]) {
        [NSWorkspace.sharedWorkspace activateFileViewerSelectingURLs:@[url]];
        reply(@{@"requested":@YES});return;
    }
    if (window.attachedSheet) {reply(@{@"error":@"请先关闭当前面板。"});return;}
    if ([row[@"offline"] boolValue]) {
        if (![action isEqual:@"outputFetch"]) {reply(@{@"error":@"请先从 iCloud 下载文件。"});return;}
        NSAlert *alert=[NSAlert new];
        alert.messageText=@"从 iCloud 下载到原位置？";
        alert.informativeText=[NSString stringWithFormat:@"%@  ·  %@。下载完成后请刷新列表。",row[@"name"],
            [NSByteCountFormatter stringFromByteCount:[row[@"bytes"] longLongValue] countStyle:NSByteCountFormatterCountStyleFile]];
        [alert addButtonWithTitle:@"下载"];[alert addButtonWithTitle:@"取消"];
        if ([alert runModal]!=NSAlertFirstButtonReturn) {reply(@{@"cancelled":@YES});return;}
        NSError *error=nil;
        if (valid(row) && [NSFileManager.defaultManager startDownloadingUbiquitousItemAtURL:url error:&error])
            reply(@{@"fetching":@YES});
        else reply(@{@"error":error.localizedDescription?:@"请在访达中下载后刷新。"});
        return;
    }
    if ([action isEqual:@"outputOpen"]) {
        NSString *ext=url.pathExtension.lowercaseString;
        if (access(url.fileSystemRepresentation,R_OK) || !access(url.fileSystemRepresentation,X_OK)
            || [@[@"command",@"workflow",@"pkg",@"mpkg",@"terminal",@"scpt",@"applescript",@"webloc",@"url",@"sh",@"tool",@"action",@"shortcut",@"inetloc",@"app",@"alias"] containsObject:ext]) {
            reply(@{@"error":@"无法读取或不支持启动此文件，请在 Finder 中核对。"});return;
        }
        [NSWorkspace.sharedWorkspace openURL:url configuration:NSWorkspaceOpenConfiguration.configuration
            completionHandler:^(NSRunningApplication *app,NSError *error){
                dispatch_async(dispatch_get_main_queue(),^{
                    reply(app?@{@"opened":@YES}:@{@"error":error.localizedDescription?:@"未找到默认应用。"});
                });
            }];
        return;
    }
    if ([action isEqual:@"outputSave"]) {
        NSSavePanel *panel=NSSavePanel.savePanel;
        panel.title=@"下载副本";panel.prompt=@"保存";panel.nameFieldStringValue=row[@"name"];
        panel.directoryURL=[NSFileManager.defaultManager URLsForDirectory:NSDownloadsDirectory inDomains:NSUserDomainMask].firstObject;
        panel.canCreateDirectories=YES;panel.extensionHidden=NO;
        panel.message=[NSString stringWithFormat:@"另存一份副本（%@）。原件保留，已有文件不会覆盖。",
          [NSByteCountFormatter stringFromByteCount:[row[@"bytes"] longLongValue] countStyle:NSByteCountFormatterCountStyleFile]];
        [panel beginSheetModalForWindow:window completionHandler:^(NSModalResponse result){
            if (result!=NSModalResponseOK || !panel.URL) {reply(@{@"cancelled":@YES});return;}
            NSURL *dest=panel.URL;
            dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0),^{
                NSString *error=copyOutput(row,dest);
                dispatch_async(dispatch_get_main_queue(),^{reply(error?@{@"error":error}:@{@"saved":dest.path});});
            });
        }];
        return;
    }
    if (![action isEqual:@"outputPreview"]) {reply(@{@"error":changed});return;}
    NSRect bounds=NSMakeRect(0,0,MIN(940,window.frame.size.width-50),MIN(690,window.frame.size.height-76));
    NSPanel *panel=[[NSPanel alloc] initWithContentRect:bounds styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskResizable
                                                  backing:NSBackingStoreBuffered defer:NO];
    panel.title=row[@"name"];panel.releasedWhenClosed=NO;
    QLPreviewView *view=[[QLPreviewView alloc] initWithFrame:NSMakeRect(0,48,bounds.size.width,bounds.size.height-48)
                                                     style:QLPreviewViewStyleNormal];
    if (!view) {reply(@{@"error":@"系统无法预览，请在访达中查看。"});return;}
    view.autoresizingMask=NSViewWidthSizable|NSViewHeightSizable;
    view.shouldCloseWithWindow=NO;
    [panel.contentView addSubview:view];
    NSButton *done=[NSButton buttonWithTitle:@"完成" target:self action:@selector(closePreview:)];
    done.frame=NSMakeRect(bounds.size.width-102,8,88,32);done.keyEquivalent=@"\033";
    done.autoresizingMask=NSViewMinXMargin;
    [panel.contentView addSubview:done];
    NSTextField *label=[NSTextField labelWithString:row[@"name"]];
    label.frame=NSMakeRect(16,14,bounds.size.width-135,20);
    label.lineBreakMode=NSLineBreakByTruncatingMiddle;label.autoresizingMask=NSViewWidthSizable;
    [panel.contentView addSubview:label];
    self.preview=panel;
    view.previewItem=(id<QLPreviewItem>)url;
    [window beginSheet:panel completionHandler:^(NSModalResponse result){
        [view close];self.preview=nil;reply(@{@"previewed":@YES});
    }];
}
@end
