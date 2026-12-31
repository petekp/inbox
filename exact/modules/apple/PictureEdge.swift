import CoreGraphics
import Foundation
import ImageIO

/// The color around a picture, by the rule of `edgeColor` in `herdr/src/picture-edge.ts`.
enum PictureEdge {
    private static let side = 64
    private static let mainShare = 0.3
    private static let levels = 16
    private static let clearAlpha = 128

    /// The color most of the border of the picture at `file` has, else the border's mean, as CSS writes it. Empty for a
    /// see-through border, and for a file iOS cannot draw.
    static func color(of file: URL) -> String {
        guard let border = border(of: file) else { return "" }
        let solid = border.filter { $0[3] >= clearAlpha }
        guard solid.count * 2 >= border.count, !solid.isEmpty else { return "" }
        let groups = Dictionary(grouping: solid) { pixel in pixel.prefix(3).map { $0 / levels } }
        let main = groups.values.max { $0.count < $1.count } ?? solid
        let pixels = Double(main.count) >= Double(solid.count) * mainShare ? main : solid
        let mean = (0 ..< 3).map { i in Int((Double(pixels.reduce(0) { $0 + $1[i] }) / Double(pixels.count)).rounded()) }
        return "rgb(\(mean[0]) \(mean[1]) \(mean[2]))"
    }

    private static func border(of file: URL) -> [[Int]]? {
        let small: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: side * 8,
        ]
        guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, small as CFDictionary),
              let space = CGColorSpace(name: CGColorSpace.sRGB),
              let drawing = CGContext(data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { return nil }
        drawing.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
        guard let data = drawing.data else { return nil }
        let bytes = data.bindMemory(to: UInt8.self, capacity: side * side * 4)
        let edges = [0, side - 1]
        return (0 ..< side * side).filter { edges.contains($0 % side) || edges.contains($0 / side) }.map { i in
            let pixel = (0 ..< 4).map { Int(bytes[i * 4 + $0]) }
            let alpha = max(1, pixel[3])
            return pixel.prefix(3).map { min(255, $0 * 255 / alpha) } + [pixel[3]]
        }
    }
}
