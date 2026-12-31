import CoreImage
import ImageIO
import UIKit

/// Reads the pictures of a question's points off the main thread, and keeps them decoded and ready to draw.
final class PictureStore {
    /// `card` fills a card of the row's stack, `screen` fills the screen, `full` has the picture's own pixels, and
    /// `glow` is the dark blurred copy behind the page.
    enum Size { case card, screen, full, glow }

    private struct Key: Hashable {
        let name: String, size: Size
    }

    private let folder: URL
    private let queue = OperationQueue()
    private var ready: [Key: UIImage] = [:]
    private var waiting: [Key: [(UIImage) -> Void]] = [:]

    init(folder: URL) {
        self.folder = folder
        queue.maxConcurrentOperationCount = 2
        queue.qualityOfService = .userInitiated
    }

    func image(_ name: String, _ size: Size) -> UIImage? { ready[Key(name: name, size: size)] }

    /// The sharpest copy that is ready to fill the screen.
    func best(_ name: String) -> UIImage? { image(name, .screen) ?? image(name, .card) }

    /// Calls `then` at once when the picture is ready. A picture that iOS cannot read never calls it.
    func load(_ name: String, _ size: Size, then: @escaping (UIImage) -> Void = { _ in }) {
        guard name != "", !name.contains("/") else { return }
        let key = Key(name: name, size: size)
        if let image = ready[key] { return then(image) }
        guard waiting[key] == nil else {
            waiting[key]?.append(then)
            return
        }
        waiting[key] = [then]
        let file = folder.appendingPathComponent(name)
        queue.addOperation { [weak self] in
            let image = Self.read(file, size)
            DispatchQueue.main.async {
                guard let self else { return }
                let asked = self.waiting.removeValue(forKey: key) ?? []
                guard let image else { return }
                self.ready[key] = image
                for tell in asked { tell(image) }
            }
        }
    }

    /// Lets go of the large copies of every picture but `names`.
    func keep(_ names: Set<String>) {
        ready = ready.filter { $0.key.size == .card || $0.key.size == .glow || names.contains($0.key.name) }
    }

    func keepFull(_ name: String) {
        ready = ready.filter { $0.key.size != .full || $0.key.name == name }
    }

    // MARK: Reading

    private static let screenSide = 2622.0
    private static let cardSide = 480.0
    private static let mostPixels = 24_000_000.0
    private static let glowSide = 160.0
    private static let brush = CIContext()

    private static func read(_ file: URL, _ size: Size) -> UIImage? {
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
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        if size == .glow { return glow(of: image) }
        let shown = UIImage(cgImage: image)
        return shown.preparingForDisplay() ?? shown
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
