// Records one window, or a whole display, with ScreenCaptureKit into an H.264 movie, and writes the host time of the
// movie's first frame beside it. Python's time.monotonic() reads the same clock, so the driver's
// log lines up with the frames.
//
//   record <window title> <out.mov> [seconds]      stops after that long, or on SIGINT or SIGTERM
//   record --display <out.mov> [seconds]           records the main display, as in a VM that boots with no window
//
// Frames arrive only when the window changes, so the movie has a variable frame rate. The cut
// resamples it to the video's frame rate.
import AppKit
import AVFoundation
import CoreMedia
import Foundation
import ScreenCaptureKit

// Its state is touched only on `queue`, where ScreenCaptureKit delivers the frames.
final class Recorder: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    private let writer: AVAssetWriter
    private let input: AVAssetWriterInput
    private let sidecar: URL
    private let info: [String: Any]
    private var started = false
    private(set) var count = 0
    private let queue = DispatchQueue(label: "record")

    init(url: URL, width: Int, height: Int, info: [String: Any]) throws {
        try? FileManager.default.removeItem(at: url)
        writer = try AVAssetWriter(outputURL: url, fileType: .mov)
        input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: width,
            AVVideoHeightKey: height,
            // The stream delivers sRGB, and video on the web is read as BT.709, whose primaries match.
            AVVideoColorPropertiesKey: [
                AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
                AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
                AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
            ],
            AVVideoCompressionPropertiesKey: [
                AVVideoAverageBitRateKey: 60_000_000,
                AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
                AVVideoExpectedSourceFrameRateKey: 60,
            ],
        ])
        input.expectsMediaDataInRealTime = true
        writer.add(input)
        // Written as it goes, so a recording cut short still opens.
        writer.movieFragmentInterval = CMTime(value: 5, timescale: 1)
        sidecar = url.deletingPathExtension().appendingPathExtension("json")
        self.info = info
        super.init()
    }

    var sampleQueue: DispatchQueue { queue }

    func stream(_ stream: SCStream, didOutputSampleBuffer buffer: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, buffer.isValid,
              let attachments = CMSampleBufferGetSampleAttachmentsArray(buffer, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]],
              let raw = attachments.first?[.status] as? Int, SCFrameStatus(rawValue: raw) == .complete else { return }
        let time = CMSampleBufferGetPresentationTimeStamp(buffer)
        if !started {
            started = true
            writer.startWriting()
            writer.startSession(atSourceTime: time)
            var info = self.info
            info["firstFrameHostTime"] = time.seconds
            try? JSONSerialization.data(withJSONObject: info, options: [.prettyPrinted]).write(to: sidecar)
        }
        if input.isReadyForMoreMediaData {
            input.append(buffer)
            count += 1
        }
    }

    // The system can end a stream by itself. A new stream then carries on in the same movie, and the log says when.
    func stream(_ stream: SCStream, didStopWithError error: Error) {
        print("record: the stream stopped at \(CMClockGetTime(CMClockGetHostTimeClock()).seconds): \(error)")
        fflush(stdout)
        streamEnded.signal()
    }

    func finish() async {
        await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
            queue.async {
                guard self.started else { done.resume(); return }
                self.input.markAsFinished()
                self.writer.finishWriting { done.resume() }
            }
        }
    }
}

func fail(_ message: String) -> Never {
    FileHandle.standardError.write((message + "\n").data(using: .utf8)!)
    exit(1)
}

// ScreenCaptureKit's window filter needs a window-server connection, which NSApplication opens.
_ = NSApplication.shared

let args = CommandLine.arguments
guard args.count >= 3 else { fail("usage: record <window title>|--display <out.mov> [seconds]") }
let title = args[1]
let out = URL(fileURLWithPath: args[2])
let limit = args.count > 3 ? Double(args[3]) : nil

// `streamEnded` wakes the wait below, for a stop the person asked for and for a stream the system ended.
let streamEnded = DispatchSemaphore(value: 0)
nonisolated(unsafe) var isStopAsked = false
for sig in [SIGINT, SIGTERM] {
    signal(sig, SIG_IGN)
    let source = DispatchSource.makeSignalSource(signal: sig, queue: .main)
    source.setEventHandler {
        isStopAsked = true
        streamEnded.signal()
    }
    source.resume()
    // Kept alive for the life of the process.
    _ = Unmanaged.passRetained(source)
}

Task {
    do {
        let content = try await SCShareableContent.current
        let filter: SCContentFilter
        let size: CGSize
        if title == "--display" {
            guard let display = content.displays.first(where: { $0.displayID == CGMainDisplayID() }) else {
                fail("record: no main display")
            }
            filter = SCContentFilter(display: display, excludingWindows: [])
            size = display.frame.size
        } else {
            guard let window = content.windows.first(where: { $0.title == title && $0.isOnScreen }) else {
                fail("record: no window titled \(title) on screen")
            }
            filter = SCContentFilter(desktopIndependentWindow: window)
            size = window.frame.size
        }
        let scale = Double(filter.pointPixelScale)
        let width = Int(size.width * scale)
        let height = Int(size.height * scale)
        let config = SCStreamConfiguration()
        config.width = width
        config.height = height
        config.minimumFrameInterval = CMTime(value: 1, timescale: 60)
        config.showsCursor = false
        config.ignoreShadowsSingleWindow = true
        config.pixelFormat = kCVPixelFormatType_32BGRA
        config.colorSpaceName = CGColorSpace.sRGB
        config.queueDepth = 8
        let info: [String: Any] = [
            "window": title,
            "points": [size.width, size.height],
            "pixels": [width, height],
        ]
        let recorder = try Recorder(url: out, width: width, height: height, info: info)
        let deadline: DispatchTime = limit.map { .now() + $0 } ?? .distantFuture
        var isOver = false
        while !isOver {
            let stream = SCStream(filter: filter, configuration: config, delegate: recorder)
            try stream.addStreamOutput(recorder, type: .screen, sampleHandlerQueue: recorder.sampleQueue)
            try await stream.startCapture()
            print("recording \(width)x\(height)")
            fflush(stdout)
            isOver = await withCheckedContinuation { (done: CheckedContinuation<Bool, Never>) in
                DispatchQueue.global().async {
                    let isTimeUp = streamEnded.wait(timeout: deadline) == .timedOut
                    done.resume(returning: isTimeUp || isStopAsked)
                }
            }
            if isOver { try? await stream.stopCapture() }
        }
        await recorder.finish()
        print("wrote \(out.path), \(recorder.count) frames")
        exit(0)
    } catch {
        fail("record: \(error.localizedDescription)")
    }
}
dispatchMain()
