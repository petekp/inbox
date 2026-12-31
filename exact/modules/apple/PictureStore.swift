import CoreImage
import ImageIO
import UIKit

/// Reads the pictures of a question's points off the main thread, and keeps those near the one on screen ready to draw.
final class PictureStore {
    /// `card` fills a card of the row's stack, `screen` fills the screen, `full` has the picture's own pixels, and
    /// `glow` is the dark blurred copy behind the page.
    enum Size { case card, screen, full, glow }

    private struct Key: Hashable {
        let name: String, size: Size
    }

    private struct Asked {
        let then: (UIImage) -> Void, failed: () -> Void
    }

    private struct Found {
        let image: UIImage, pixels: CGSize
    }

    private let folder: URL
    private let queue = OperationQueue()
    private var ready: [Key: UIImage] = [:]
    private var waiting: [Key: [Asked]] = [:]
    /// The size of each picture's file in its own pixels.
    private var pixels: [String: CGSize] = [:]
    /// The pictures that iOS cannot read.
    private var broken: Set<String> = []
    /// The SVG files that Exact has drawn into a file beside them.
    private var drawn: Set<String> = []
    /// The pictures that may have more than a card's copy here, and the one that may have its own pixels.
    private var near: Set<String> = []
    private var sharp = ""

    init(folder: URL) {
        self.folder = folder
        queue.maxConcurrentOperationCount = 2
        queue.qualityOfService = .userInitiated
    }

    func image(_ name: String, _ size: Size) -> UIImage? { ready[Key(name: name, size: size)] }
    func isBroken(_ name: String) -> Bool { broken.contains(name) }
    func pixels(of name: String) -> CGSize? { pixels[name] }

    /// The sharpest copy that is ready to fill the screen.
    func best(_ name: String) -> UIImage? { image(name, .screen) ?? image(name, .card) }

    /// Calls `then` at once when the picture is ready, or `failed` when iOS cannot read it. Calls neither for a copy
    /// that nothing wants by the time it is read.
    func load(_ name: String, _ size: Size, then: @escaping (UIImage) -> Void = { _ in }, failed: @escaping () -> Void = {}) {
        guard name != "", !name.contains("/") else { return }
        guard !broken.contains(name) else { return failed() }
        let key = Key(name: name, size: size)
        if let image = ready[key] { return then(image) }
        let isAsked = waiting[key] != nil
        waiting[key, default: []].append(Asked(then: then, failed: failed))
        if !isAsked { read(key) }
    }

    private func read(_ key: Key) {
        let isDrawing = key.name.lowercased().hasSuffix(".svg")
        guard !isDrawing || drawn.contains(key.name) else { return }
        let file = isDrawing ? drawing(of: key.name) : folder.appendingPathComponent(key.name)
        queue.addOperation { [weak self] in
            let found = Self.read(file, key.size)
            DispatchQueue.main.async { self?.take(found, as: key) }
        }
    }

    private func take(_ found: Found?, as key: Key) {
        guard let found else { return fail(key.name) }
        let asked = waiting.removeValue(forKey: key) ?? []
        pixels[key.name] = found.pixels
        let isWanted = key.size == .card || (key.size == .full ? key.name == sharp : near.contains(key.name))
        guard isWanted else { return }
        ready[key] = found.image
        for one in asked { one.then(found.image) }
    }

    private func fail(_ name: String) {
        broken.insert(name)
        let asked = waiting.filter { $0.key.name == name }
        for key in asked.keys { waiting[key] = nil }
        for one in asked.values.joined() { one.failed() }
    }

    // MARK: SVG

    private func drawing(of name: String) -> URL { folder.appendingPathComponent(name + ".png") }

    /// iOS reads no SVG, so Exact's own image draws it once, and `image` is what it drew. It is nil when Exact could not.
    func draw(_ name: String, _ image: UIImage?) {
        guard name != "", !name.contains("/"), !drawn.contains(name) else { return }
        guard let image else { return fail(name) }
        let file = drawing(of: name)
        queue.addOperation { [weak self] in
            let isKept = (try? image.pngData()?.write(to: file, options: .atomic)) != nil
            DispatchQueue.main.async {
                guard let self else { return }
                guard isKept else { return self.fail(name) }
                self.drawn.insert(name)
                self.waiting.keys.filter { $0.name == name }.forEach(self.read)
            }
        }
    }

    // MARK: Memory

    /// Lets go of the large copies of every picture but `names`.
    func keep(_ names: Set<String>) {
        near = names
        ready = ready.filter { $0.key.size == .card || names.contains($0.key.name) }
    }

    /// The picture that a finger is about to open.
    func expect(_ name: String) {
        near.insert(name)
        load(name, .screen)
        load(name, .glow)
    }

    func sharpen(_ name: String, then: @escaping (UIImage) -> Void) {
        sharp = name
        ready = ready.filter { $0.key.size != .full || $0.key.name == name }
        load(name, .full, then: then)
    }

    func dropSharp() {
        sharp = ""
        ready = ready.filter { $0.key.size != .full }
    }

    /// Keeps nothing but the `cards` that the list draws.
    func drop(but cards: Set<String>) {
        dropSharp()
        near = []
        ready = ready.filter { $0.key.size == .card && cards.contains($0.key.name) }
    }

    // MARK: Reading

    private static let screenSide = 2622.0
    private static let cardSide = 480.0
    private static let mostPixels = 24_000_000.0
    private static let glowSide = 160.0
    private static let sampleSide = 64
    private static let brush = CIContext()

    private static func read(_ file: URL, _ size: Size) -> Found? {
        guard let source = CGImageSourceCreateWithURL(file as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
              let facts = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let wide = (facts[kCGImagePropertyPixelWidth] as? NSNumber)?.doubleValue,
              let tall = (facts[kCGImagePropertyPixelHeight] as? NSNumber)?.doubleValue, wide > 0, tall > 0 else { return nil }
        let long = max(wide, tall), short = min(wide, tall)
        let side = switch size {
        case .card: min(screenSide, cardSide * long / short)
        case .screen: screenSide * min(1, max(wide / 1320, tall / screenSide) > 1 ? long / max(wide / 1320, tall / screenSide) / screenSide : 1)
        case .full: long * min(1, (mostPixels / (wide * tall)).squareRoot())
        case .glow: glowSide
        }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true, kCGImageSourceThumbnailMaxPixelSize: max(1, Int(side.rounded(.up))),
        ]
        guard let thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              !(isCutShort(file) && isBlack(thumbnail)) else { return nil }
        let image = onGround(thumbnail)
        // A photo taken on its side has its width and height the other way around in the file.
        let isOnSide = (wide > tall) != (image.width > image.height)
        let pixels = isOnSide ? CGSize(width: tall, height: wide) : CGSize(width: wide, height: tall)
        let shown = UIImage(cgImage: image)
        return Found(image: size == .glow ? glow(of: image) ?? shown : shown.preparingForDisplay() ?? shown, pixels: pixels)
    }

    /// Whether `file` is a PNG with no end. iOS draws one it cannot read as plain black, and says nothing.
    private static func isCutShort(_ file: URL) -> Bool {
        guard let bytes = try? Data(contentsOf: file, options: .mappedIfSafe), bytes.starts(with: [0x89, 0x50, 0x4E, 0x47]) else { return false }
        return bytes.suffix(64).range(of: Data("IEND".utf8)) == nil
    }

    private static func isBlack(_ image: CGImage) -> Bool {
        guard let bytes = sample(of: image) else { return false }
        return !bytes.indices.contains { $0 % 4 != 3 && bytes[$0] > 0 }
    }

    /// The colors of `image` in 64 by 64 places, as red, green, blue and alpha.
    private static func sample(of image: CGImage) -> [UInt8]? {
        guard let space = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
        var bytes = [UInt8](repeating: 0, count: sampleSide * sampleSide * 4)
        let isRead = bytes.withUnsafeMutableBytes { room in
            guard let small = CGContext(data: room.baseAddress, width: sampleSide, height: sampleSide, bitsPerComponent: 8, bytesPerRow: sampleSide * 4, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
            small.draw(image, in: CGRect(x: 0, y: 0, width: sampleSide, height: sampleSide))
            return true
        }
        return isRead ? bytes : nil
    }

    /// A picture that one can see through stands on a light ground, as in a browser, or its dark ink is lost on the page.
    /// One with light ink stands on a dark ground.
    private static func onGround(_ image: CGImage) -> CGImage {
        guard let ground = ground(for: image), let space = CGColorSpace(name: CGColorSpace.sRGB),
              let page = CGContext(data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return image }
        let box = CGRect(x: 0, y: 0, width: image.width, height: image.height)
        page.setFillColor(gray: ground, alpha: 1)
        page.fill(box)
        page.draw(image, in: box)
        return page.makeImage() ?? image
    }

    private static func ground(for image: CGImage) -> CGFloat? {
        guard ![.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo), let bytes = sample(of: image) else { return nil }
        var (clear, ink, light) = (0, 0.0, 0.0)
        for i in stride(from: 0, to: bytes.count, by: 4) {
            if bytes[i + 3] < 128 { clear += 1 }
            ink += Double(bytes[i + 3])
            light += 0.2126 * Double(bytes[i]) + 0.7152 * Double(bytes[i + 1]) + 0.0722 * Double(bytes[i + 2])
        }
        guard clear * 50 > sampleSide * sampleSide else { return nil }
        return ink > 0 && light / ink > 0.6 ? 0.11 : 0.96
    }

    /// The share is of light, so a white picture ends at a dark gray, and white words have a contrast of 10 to 1 on it.
    private static func glow(of image: CGImage) -> UIImage? {
        let small = CIImage(cgImage: image)
        let share = 0.05
        let dim = CIVector(x: share, y: 0, z: 0), dimGreen = CIVector(x: 0, y: share, z: 0), dimBlue = CIVector(x: 0, y: 0, z: share)
        let dark = small.composited(over: CIImage(color: .black).cropped(to: small.extent)).clampedToExtent()
            .applyingFilter("CIGaussianBlur", parameters: [kCIInputRadiusKey: 14])
            .applyingFilter("CIColorControls", parameters: [kCIInputSaturationKey: 1.25])
            .applyingFilter("CIColorMatrix", parameters: ["inputRVector": dim, "inputGVector": dimGreen, "inputBVector": dimBlue])
        return brush.createCGImage(dark, from: small.extent).map(UIImage.init(cgImage:))
    }
}
