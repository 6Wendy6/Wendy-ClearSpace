#import "FileActions.h"
#import <QuickLookUI/QuickLookUI.h>
#import <copyfile.h>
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

static BOOL valid(NSDictionary *row) {
    NSString *path=row[@"path"];
    if (![path isKindOfClass:NSString.class] || ![path hasPrefix:[NSHomeDirectory() stringByAppendingString:@"/"]]
        || ![path.lastPathComponent isEqual:row[@"name"]]) return NO;
    // Check each component, including parents. Never traverse a redirected folder.
    struct stat s;
    for (NSString *p=path; ![p isEqual:NSHomeDirectory()]; p=p.stringByDeletingLastPathComponent) {
        if (p.length<2 || [p.lastPathComponent isEqual:@".."] || [p.lastPathComponent isEqual:@"."]
            || lstat(p.fileSystemRepresentation,&s) || S_ISLNK(s.st_mode)) return NO;
        if ([p isEqual:path] && !matches(row,s)) return NO;
    }
    return YES;
}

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

@interface FileActions ()
@property(nonatomic,copy) NSDictionary *index;
@property(nonatomic,strong) NSPanel *preview;
@end

@implementation FileActions
- (void)updateItems:(NSArray *)items {
    NSMutableDictionary *index=[NSMutableDictionary dictionary];
    for (NSDictionary *row in items) if (row[@"id"] && row[@"fingerprint"]) index[row[@"id"]]=row;
    self.index=index;
}
- (void)closePreview:(id)sender { [self.preview.sheetParent endSheet:self.preview]; }
- (void)perform:(NSString *)action identifier:(NSString *)identifier
         window:(NSWindow *)window reply:(void (^)(NSDictionary *))reply {
    NSDictionary *row=[identifier isKindOfClass:NSString.class]?self.index[identifier]:nil;
    if (!row || !valid(row)) {reply(@{@"error":changed});return;}
    NSURL *url=[NSURL fileURLWithPath:row[@"path"]];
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
