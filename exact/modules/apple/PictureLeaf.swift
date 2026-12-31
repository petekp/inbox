import UIKit

/// One page of the deck: a point's picture, which two fingers zoom, with its pin.
final class PictureLeaf: UIView, UIScrollViewDelegate {
    let zoom = UIScrollView()
    let sheet = PictureSheet()
    private let after = UIImageView()
    private let before = UIImageView()
    /// The same picture with its own pixels, over the one that fits the screen, while it is zoomed.
    private let sharp = UIImageView()
    let pin = PicturePin()
    weak var deck: DeckView?
    let index: Int
    private(set) var point = DeckFacts.Point()
    private(set) var showsBefore = false
    private(set) var room = CGRect.zero
    /// The whole picture's place on the page while it has its own size.
    private(set) var rest = CGRect.zero
    private let store: PictureStore

    init(index: Int, store: PictureStore) {
        self.index = index
        self.store = store
        super.init(frame: .zero)
        zoom.delegate = self
        zoom.contentInsetAdjustmentBehavior = .never
        zoom.showsHorizontalScrollIndicator = false
        zoom.showsVerticalScrollIndicator = false
        zoom.scrollsToTop = false
        zoom.delaysContentTouches = false
        zoom.minimumZoomScale = 1
        zoom.clipsToBounds = false
        zoom.hideEdgeEffects()
        zoom.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        addSubview(zoom)
        zoom.addSubview(sheet)
        for art in [after, before, sharp] {
            art.layer.minificationFilter = .trilinear
            sheet.addSubview(art)
        }
        sharp.layer.minificationFilter = .linear
        before.alpha = 0
        sharp.isHidden = true
        pin.isHidden = true
        sheet.addSubview(pin)
        sheet.pin = pin
        sheet.isAccessibilityElement = true
        sheet.accessibilityTraits = [.image, .adjustable]
        sheet.turned = { [weak self] step in
            guard let self, let deck = self.deck, deck.hasPage(beside: self.index, onRight: step > 0) else { return }
            deck.turnTo(self.index + step, isByHand: true)
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    // MARK: The picture

    /// The name of the picture that shows now.
    var shownName: String { (showsBefore && point.before != "") || point.picture == "" ? point.before : point.picture }
    var hasPicture: Bool { store.best(shownName) != nil }

    func show(_ point: DeckFacts.Point, showsBefore: Bool) {
        let isTurned = showsBefore != self.showsBefore && self.point.name == point.name
        let isOther = point.picture != self.point.picture || point.before != self.point.before
        self.point = point
        self.showsBefore = showsBefore
        sheet.accessibilityLabel = point.name
        if isOther {
            sharp.isHidden = true
            sharp.image = nil
            for (name, art) in [(point.picture, after), (point.before, before)] {
                art.image = store.best(name)
                store.load(name, .screen) { [weak self, weak art] image in
                    guard let self, let art, name == self.point.picture || name == self.point.before else { return }
                    let isFirst = art.image == nil
                    art.image = image
                    self.fit()
                    if isFirst { self.fadeIn(art) }
                }
            }
            fit()
        }
        if isTurned {
            sharp.isHidden = true
            UIView.animate(withDuration: UIAccessibility.isReduceMotionEnabled ? 0 : 0.16, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) { self.showSide() }
        } else {
            showSide()
        }
        pin.show(point.spot.flatMap { $0.isOnBefore == isBeforeShown ? $0 : nil })
        placePin()
    }

    private var isBeforeShown: Bool { shownName == point.before && point.before != "" }

    private func showSide() {
        // The After picture stays under the Before one, so that nothing shows through as they turn.
        before.alpha = isBeforeShown ? 1 : 0
        after.alpha = isBeforeShown && before.image?.size != after.image?.size ? 0 : 1
    }

    private func fadeIn(_ art: UIImageView) {
        guard window != nil else { return }
        let alpha = art.alpha
        art.alpha = 0
        UIView.animate(withDuration: 0.2, delay: 0, options: [.allowUserInteraction]) { art.alpha = alpha }
    }

    /// Reads the picture's own pixels, for a zoom that may come.
    func sharpen() {
        let name = shownName
        store.keepFull(name)
        store.load(name, .full) { [weak self] image in
            guard let self, self.shownName == name else { return }
            self.sharp.image = image
            self.showSharp()
        }
    }

    private func showSharp() {
        let isDue = sharp.image != nil && zoom.zoomScale > 1.05
        if sharp.isHidden == isDue { sharp.isHidden = !isDue }
    }

    // MARK: Its place

    func place(in room: CGRect) {
        guard room != self.room || zoom.frame != bounds else { return }
        self.room = room
        zoom.frame = bounds
        fit()
    }

    private func fitted(_ image: UIImage?, in size: CGSize) -> CGSize {
        guard let image = image?.size, image.width > 0, image.height > 0, size.width > 0, size.height > 0 else { return .zero }
        let scale = min(size.width / image.width, size.height / image.height)
        return CGSize(width: image.width * scale, height: image.height * scale)
    }

    private func fit() {
        let main = after.image ?? before.image
        let size = fitted(main, in: room.size)
        guard size.width > 0 else { return }
        rest = CGRect(x: room.midX - size.width / 2, y: room.midY - size.height / 2, width: size.width, height: size.height)
        let scale = zoom.zoomScale
        guard scale <= 1.001 else { return }
        zoom.zoomScale = 1
        sheet.frame = CGRect(origin: .zero, size: size)
        zoom.contentSize = size
        after.frame = sheet.bounds
        let early = fitted(before.image, in: size)
        before.frame = CGRect(x: (size.width - early.width) / 2, y: (size.height - early.height) / 2, width: early.width, height: early.height)
        sharp.frame = isBeforeShown ? before.frame : after.frame
        let pixels = (main?.size.width ?? 0) / max(1, size.width * max(1, traitCollection.displayScale))
        zoom.maximumZoomScale = min(12, max(4, pixels * 3))
        // UIKit makes the pinch once there is a range to zoom in.
        zoom.pinchGestureRecognizer?.addTarget(self, action: #selector(pinched))
        inset()
        zoom.contentOffset = CGPoint(x: -zoom.contentInset.left, y: -zoom.contentInset.top)
        placePin()
    }

    /// Moves the picture from its place above the words to the middle of the screen as it grows.
    private func inset() {
        let scale = zoom.zoomScale
        let (wide, tall) = (rest.width * scale, rest.height * scale)
        let share = min(1, max(0, (scale - 1) / 0.6))
        func mix(_ a: CGFloat, _ b: CGFloat) -> CGFloat { a + (b - a) * share }
        let shrunk = scale < 1 ? (rest.height - tall) / 2 : 0
        let aside = scale < 1 ? (rest.width - wide) / 2 : 0
        let middle = CGPoint(x: max(0, (bounds.width - wide) / 2), y: max(0, (bounds.height - tall) / 2))
        let next = UIEdgeInsets(
            top: mix(rest.minY + shrunk, middle.y), left: mix(rest.minX + aside, middle.x),
            bottom: mix(bounds.height - rest.maxY + shrunk, middle.y), right: mix(bounds.width - rest.maxX + aside, middle.x)
        )
        if zoom.contentInset != next { zoom.contentInset = next }
    }

    private(set) var isPinched = false

    /// The words come back as two fingers let go of a picture made smaller, and not once it has settled.
    @objc private func pinched(_ pinch: UIPinchGestureRecognizer) {
        let isPinched = pinch.state == .began || pinch.state == .changed
        guard isPinched != self.isPinched else { return }
        self.isPinched = isPinched
        deck?.showCalm()
        if isPinched { deck?.tellBare() }
    }

    var isZoomed: Bool { zoom.zoomScale > 1.01 }

    /// The picture's box on the page as the screen has it.
    var shownRect: CGRect { sheet.convert(isBeforeShown ? before.frame : after.frame, to: self) }

    func zoomOut(isAnimated: Bool = true) {
        guard zoom.zoomScale != 1 else { return }
        guard isAnimated, !UIAccessibility.isReduceMotionEnabled else {
            zoom.zoomScale = 1
            return fit()
        }
        UIView.animate(withDuration: 0.36, delay: 0, usingSpringWithDamping: 0.92, initialSpringVelocity: 0, options: [.allowUserInteraction]) {
            self.zoom.zoomScale = 1
            self.inset()
            self.zoom.contentOffset = CGPoint(x: -self.zoom.contentInset.left, y: -self.zoom.contentInset.top)
        }
    }

    // MARK: Two fingers

    func viewForZooming(in scrollView: UIScrollView) -> UIView? { hasPicture ? sheet : nil }

    private var hasTicked = false
    private var lastScale: CGFloat = 1

    func scrollViewWillBeginZooming(_ scrollView: UIScrollView, with view: UIView?) {
        hasTicked = false
        lastScale = zoom.zoomScale
        deck?.zoomBegan(self)
    }

    func scrollViewDidZoom(_ scrollView: UIScrollView) {
        inset()
        showSharp()
        pin.keepSize(zoom: zoom.zoomScale)
        let now = zoom.zoomScale
        let isPinched = zoom.pinchGestureRecognizer.map { $0.state == .began || $0.state == .changed } ?? false
        let isPastMost = now > zoom.maximumZoomScale && lastScale <= zoom.maximumZoomScale
        let isPastLeast = now < 1 && lastScale >= 1
        if isPinched, !hasTicked, isPastMost || isPastLeast {
            hasTicked = true
            deck?.pages.ticks.zoomLimit()
        }
        lastScale = now
    }

    func scrollViewDidEndZooming(_ scrollView: UIScrollView, with view: UIView?, atScale scale: CGFloat) {
        if scale <= 1.01, zoom.zoomScale != 1 { zoomOut() }
        deck?.zoomEnded(self, isZoomed: scale > 1.01)
    }

    // MARK: A pan past the edge of a zoomed picture

    private var grab: (offset: CGFloat, moved: CGFloat)?
    private var isPastEdge = false

    func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
        grab = isZoomed ? (zoom.contentOffset.x, zoom.panGestureRecognizer.translation(in: self).x) : nil
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        guard let grab, zoom.isDragging, !zoom.isZooming, zoom.panGestureRecognizer.numberOfTouches == 1 else { return }
        let least = -zoom.contentInset.left
        let most = max(least, zoom.contentSize.width + zoom.contentInset.right - zoom.bounds.width)
        let asked = grab.offset - (zoom.panGestureRecognizer.translation(in: self).x - grab.moved)
        let edge = min(most, max(least, asked))
        let over = asked - edge
        guard over != 0, deck?.hasPage(beside: index, onRight: over > 0) == true else {
            if isPastEdge { deck?.handOver(0) }
            isPastEdge = false
            return
        }
        isPastEdge = true
        if zoom.contentOffset.x != edge { zoom.contentOffset.x = edge }
        deck?.handOver(over)
    }

    func scrollViewWillEndDragging(_ scrollView: UIScrollView, withVelocity velocity: CGPoint, targetContentOffset target: UnsafeMutablePointer<CGPoint>) {
        grab = nil
        guard isPastEdge else { return }
        isPastEdge = false
        target.pointee.x = zoom.contentOffset.x
        deck?.endHandOver(speed: velocity.x * 1000)
    }

    // MARK: The pin

    /// The place on the shown picture under a point of this page, or nil when there is no picture there.
    func spot(at place: CGPoint, isInside: Bool = true) -> PictureSpot? {
        let box = shownRect
        guard box.width > 0, !isInside || box.contains(place) else { return nil }
        return PictureSpot(x: Double((place.x - box.minX) / box.width), y: Double((place.y - box.minY) / box.height), isOnBefore: isBeforeShown)
    }

    func placePin() {
        guard let spot = pin.spot else { return }
        let box = isBeforeShown ? before.frame : after.frame
        pin.center = CGPoint(x: box.minX + CGFloat(spot.x) * box.width, y: box.minY + CGFloat(spot.y) * box.height)
        pin.keepSize(zoom: zoom.zoomScale)
    }

    /// The pin's place on the page, wherever the page itself has moved to.
    var pinRest: CGPoint { sheet.convert(pin.center, to: self) }

    /// The pin as it looks now, for the moment the picture leaves its page.
    func pinCopy() -> UIView? {
        guard !pin.isHidden, pin.alpha > 0.01, let copy = pin.snapshotView(afterScreenUpdates: false) else { return nil }
        let box = pin.convert(pin.bounds, to: self)
        copy.center = CGPoint(x: box.midX, y: box.midY)
        return copy
    }
}

/// The picture's own box. VoiceOver swipes up or down on it to turn the page, and a pin at its edge still takes a finger.
final class PictureSheet: UIView {
    weak var pin: PicturePin?
    var turned: (Int) -> Void = { _ in }

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        if super.point(inside: point, with: event) { return true }
        guard let pin, !pin.isHidden else { return false }
        return pin.point(inside: convert(point, to: pin), with: event)
    }

    override func accessibilityIncrement() { turned(1) }
    override func accessibilityDecrement() { turned(-1) }
}
