import UIKit

/// Where a picture is and how it is cut: a card of the row's stack, the whole picture on the page, or any shape between.
struct PictureShape {
    var middle: CGPoint
    var size: CGSize
    var round: CGFloat
    /// 1 for a card that lies on the list, 0 for a picture on the page.
    var isCard: CGFloat
    var turn: CGFloat = 0
    var scale: CGFloat = 1

    var rect: CGRect { CGRect(x: middle.x - size.width / 2, y: middle.y - size.height / 2, width: size.width, height: size.height) }

    static func whole(_ rect: CGRect) -> PictureShape {
        PictureShape(middle: CGPoint(x: rect.midX, y: rect.midY), size: rect.size, round: 0, isCard: 0)
    }
}

/// A picture cut to its frame from its top left, where its words start. The stack's cards and the picture that flies between the row and the page are the same view.
final class PictureCard: UIView {
    static let size = CGSize(width: 128, height: 156)
    static let round: CGFloat = 14

    private let clip = UIView()
    private let art = UIImageView()
    private let rim = UIView()
    /// Stands in for a picture that iOS cannot draw.
    private lazy var sign = UIImageView(image: UIImage(systemName: "photo.badge.exclamationmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 30, weight: .regular)))
    private(set) var name = ""

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        clip.clipsToBounds = true
        clip.layer.cornerCurve = .continuous
        clip.backgroundColor = .secondarySystemFill
        art.contentMode = .scaleToFill
        art.layer.minificationFilter = .trilinear
        rim.layer.cornerCurve = .continuous
        rim.layer.borderWidth = 1
        layer.shadowColor = UIColor.black.cgColor
        layer.shadowRadius = 11
        layer.shadowOffset = CGSize(width: 0, height: 6)
        layer.shadowPath = UIBezierPath(roundedRect: CGRect(origin: .zero, size: Self.size), cornerRadius: Self.round).cgPath
        addSubview(clip)
        clip.addSubview(art)
        addSubview(rim)
        colorRim()
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (card: PictureCard, _) in card.colorRim() }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    private var shade: Float { traitCollection.userInterfaceStyle == .dark ? 0.55 : 0.24 }

    private func colorRim() {
        rim.layer.borderColor = UIColor.label.resolvedColor(with: traitCollection).withAlphaComponent(0.13).cgColor
        if layer.shadowOpacity > 0 { layer.shadowOpacity = shade }
    }

    func show(_ name: String, _ image: UIImage?) {
        self.name = name
        art.image = image
        clip.backgroundColor = image == nil ? .secondarySystemFill : .clear
        art.frame = cover(clip.bounds.size)
        if sign.superview != nil { sign.removeFromSuperview() }
    }

    func showBroken() {
        sign.tintColor = .secondaryLabel
        sign.center = CGPoint(x: clip.bounds.midX, y: clip.bounds.midY)
        clip.addSubview(sign)
    }

    var hasImage: Bool { art.image != nil }

    func take(_ shape: PictureShape) {
        let bounds = CGRect(origin: .zero, size: shape.size)
        self.bounds = bounds
        center = shape.middle
        transform = CGAffineTransform(rotationAngle: shape.turn).scaledBy(x: shape.scale, y: shape.scale)
        clip.frame = bounds
        clip.layer.cornerRadius = shape.round
        art.frame = cover(shape.size)
        rim.frame = bounds
        rim.layer.cornerRadius = shape.round
        rim.alpha = shape.isCard
        layer.shadowOpacity = shade * Float(shape.isCard)
    }

    /// What the screen shows of the card in the middle of a move.
    func shown() -> PictureShape {
        let now = layer.presentation() ?? layer
        let round = clip.layer.presentation()?.cornerRadius ?? clip.layer.cornerRadius
        let isCard = CGFloat(rim.layer.presentation()?.opacity ?? rim.layer.opacity)
        return PictureShape(middle: now.position, size: now.bounds.size, round: round, isCard: isCard)
    }

    private func cover(_ size: CGSize) -> CGRect {
        guard let image = art.image?.size, image.width > 0, image.height > 0 else { return CGRect(origin: .zero, size: size) }
        let scale = max(size.width / image.width, size.height / image.height)
        let drawn = CGSize(width: image.width * scale, height: image.height * scale)
        return CGRect(origin: .zero, size: drawn)
    }
}
