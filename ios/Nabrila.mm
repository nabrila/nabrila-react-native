#import "Nabrila.h"

#if __has_include("Nabrila/Nabrila-Swift.h")
#import "Nabrila/Nabrila-Swift.h"
#else
#import "Nabrila-Swift.h"
#endif

/// Only reads arguments and hands the work to `NabrilaNative` (Swift), which answers with a result
/// or a stable error code (architecture.md, 3.17, rule 5).
@implementation Nabrila

/// Turns the promise's two blocks into the one `NabrilaNative` calls.
typedef void (^NabrilaSettle)(id _Nullable, NSString *_Nullable, NSString *_Nullable);

static NabrilaSettle settle(RCTPromiseResolveBlock resolve, RCTPromiseRejectBlock reject)
{
  return ^(id _Nullable result, NSString *_Nullable code, NSString *_Nullable message) {
    if (code != nil) {
      reject(code, message ?: code, nil);
    } else {
      resolve(result);
    }
  };
}

static NabrilaNative *native(void)
{
  return [NabrilaNative shared];
}

- (void)nativeProbe:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  resolve([NativeProbe describe]);
}

- (void)deviceModel:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [native() deviceModel:settle(resolve, reject)];
}

- (void)deviceInfo:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [native() deviceInfo:settle(resolve, reject)];
}

- (void)appInfo:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [native() appInfo:settle(resolve, reject)];
}

- (void)captureScreen:(JS::NativeNabrila::NativeCaptureOptions &)options
              resolve:(RCTPromiseResolveBlock)resolve
               reject:(RCTPromiseRejectBlock)reject
{
  [native() captureScreen:options.maxSide() done:settle(resolve, reject)];
}

- (void)takeReplay:(double)budgetBytes
         originMs:(double)originMs
          resolve:(RCTPromiseResolveBlock)resolve
           reject:(RCTPromiseRejectBlock)reject
{
  [native() takeReplay:budgetBytes originMs:originMs done:settle(resolve, reject)];
}

- (void)freezeReplay:(double)originMs
             resolve:(RCTPromiseResolveBlock)resolve
              reject:(RCTPromiseRejectBlock)reject
{
  [native() freezeReplay:originMs done:settle(resolve, reject)];
}

- (void)packReplay:(NSString *)ref
       budgetBytes:(double)budgetBytes
           resolve:(RCTPromiseResolveBlock)resolve
            reject:(RCTPromiseRejectBlock)reject
{
  [native() packReplay:ref budgetBytes:budgetBytes done:settle(resolve, reject)];
}

- (void)startReplay:(JS::NativeNabrila::NativeReplayOptions &)options
{
  [native() startReplay:@{
    @"frameIntervalMs" : @(options.frameIntervalMs()),
    @"maxFrames" : @(options.maxFrames()),
    @"maxMemoryBytes" : @(options.maxMemoryBytes()),
    @"maxSide" : @(options.maxSide()),
    @"imageQuality" : @(options.imageQuality()),
    @"videoQuality" : @(options.videoQuality()),
    @"maskAllText" : @(options.maskAllText()),
    @"maskAllImages" : @(options.maskAllImages()),
  }];
}

- (void)setNativeViewMark:(double)veil
                    edge:(double)edge
                   label:(double)label
         labelBackground:(double)labelBackground
                    text:(NSString *)text
{
  [native() setNativeViewMark:veil edge:edge label:label labelBackground:labelBackground text:text];
}

- (void)stopReplay
{
  [native() stopReplay];
}

- (void)replayAnswered
{
  [native() replayAnswered];
}

- (void)startPerformance
{
  [native() startPerformance];
}

- (void)stopPerformance
{
  [native() stopPerformance];
}

- (void)pausePerformance
{
  [native() pausePerformance];
}

- (void)resumePerformance
{
  [native() resumePerformance];
}

- (void)readPerformance:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [native() readPerformance:settle(resolve, reject)];
}

- (void)attachmentUri:(NSString *)ref
              resolve:(RCTPromiseResolveBlock)resolve
               reject:(RCTPromiseRejectBlock)reject
{
  [native() attachmentUri:ref done:settle(resolve, reject)];
}

- (void)copySensitive:(NSString *)text
              resolve:(RCTPromiseResolveBlock)resolve
               reject:(RCTPromiseRejectBlock)reject
{
  [native() copySensitive:text done:settle(resolve, reject)];
}

- (void)releaseAttachment:(NSString *)ref
                  resolve:(RCTPromiseResolveBlock)resolve
                   reject:(RCTPromiseRejectBlock)reject
{
  [native() releaseAttachment:ref done:settle(resolve, reject)];
}

- (void)sealToOutbox:(JS::NativeNabrila::NativeSealRequest &)request
             resolve:(RCTPromiseResolveBlock)resolve
              reject:(RCTPromiseRejectBlock)reject
{
  [native() sealToOutbox:request.name()
            manifestJson:request.manifestJson()
                  pngRef:request.pngRef()
               replayRef:request.replayRef()
                    done:settle(resolve, reject)];
}

- (void)listOutbox:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [native() listOutbox:settle(resolve, reject)];
}

- (void)readOutboxText:(NSString *)file
               resolve:(RCTPromiseResolveBlock)resolve
                reject:(RCTPromiseRejectBlock)reject
{
  [native() readOutboxText:file done:settle(resolve, reject)];
}

- (void)writeOutboxText:(NSString *)file
                   text:(NSString *)text
                resolve:(RCTPromiseResolveBlock)resolve
                 reject:(RCTPromiseRejectBlock)reject
{
  [native() writeOutboxText:file text:text done:settle(resolve, reject)];
}

- (void)outboxFileExists:(NSString *)file
                 resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject
{
  [native() outboxFileExists:file done:settle(resolve, reject)];
}

- (void)removeOutboxFile:(NSString *)file
                 resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject
{
  [native() removeOutboxFile:file done:settle(resolve, reject)];
}

- (void)upload:(JS::NativeNabrila::NativeUploadRequest &)request
       resolve:(RCTPromiseResolveBlock)resolve
        reject:(RCTPromiseRejectBlock)reject
{
  NSMutableArray<NSDictionary<NSString *, NSString *> *> *headers = [NSMutableArray new];
  auto list = request.headers();
  for (size_t i = 0; i < list.size(); i++) {
    auto header = list.at(i);
    [headers addObject:@{@"name" : header.name() ?: @"", @"value" : header.value() ?: @""}];
  }
  NSString *file = request.bodyFile();
  __weak Nabrila *weakSelf = self;
  [native() upload:request.method()
               url:request.url()
           headers:headers
          bodyFile:file
        bodyBase64:request.bodyBase64()
            idleMs:request.idleTimeoutMs()
           totalMs:request.totalTimeoutMs()
         ceilingMs:request.ceilingMs()
          progress:^(BOOL last) {
            [weakSelf emitOnUploadProgress:@{@"file" : file, @"last" : @(last)}];
          }
              done:settle(resolve, reject)];
}

- (void)beginBackground:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [native() beginBackground:settle(resolve, reject)];
}

- (void)endBackground:(double)task
              resolve:(RCTPromiseResolveBlock)resolve
               reject:(RCTPromiseRejectBlock)reject
{
  [native() endBackground:task done:settle(resolve, reject)];
}

- (void)readStorage:(NSString *)name
            resolve:(RCTPromiseResolveBlock)resolve
             reject:(RCTPromiseRejectBlock)reject
{
  [native() readStorage:name done:settle(resolve, reject)];
}

- (void)writeStorage:(NSString *)name
                text:(NSString *)text
             resolve:(RCTPromiseResolveBlock)resolve
              reject:(RCTPromiseRejectBlock)reject
{
  [native() writeStorage:name text:text done:settle(resolve, reject)];
}

- (void)removeStorage:(NSString *)name
              resolve:(RCTPromiseResolveBlock)resolve
               reject:(RCTPromiseRejectBlock)reject
{
  [native() removeStorage:name done:settle(resolve, reject)];
}

// The shake gesture is listened to only between startShake and stopShake; both are safe to repeat.
- (void)startShake
{
  __weak Nabrila *weakSelf = self;
  [native() startShake:^{
    [weakSelf emitOnShake];
  }];
}

- (void)stopShake
{
  [native() stopShake];
}

- (void)invalidate
{
  [native() stopShake];
  [native() stopReplay];
  [native() forgetReplay];
  [native() stopPerformance];
  [native() setNativeViewMark:0 edge:0 label:0 labelBackground:0 text:@""];
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeNabrilaSpecJSI>(params);
}

+ (NSString *)moduleName
{
  return @"Nabrila";
}

@end
