import UIKit

/// Turns the pages after a press. A finger on the pictures stops it, and UIKit then follows the finger.
final class PointsPager: NSObject {
    let scroll: UIScrollView
    private var at = -1
    private var count = ""
    private var spring = Spring([0], near: 0.3)
    private let clock = FrameClock()
    private var ignoresFinger = false
    private var isRotated = false
    private var width: CGFloat { scroll.bounds.width }
    private var shownWidth: CGFloat = 0
    private var shownContent: CGFloat = 0
    private var sizes: [NSKeyValueObservation] = []

    init(_ scroll: UIScrollView) {
        self.scroll = scroll
        super.init()
        spring.stiffness = 300
        spring.damping = 34
        clock.tick = { [weak self] in self?.tick($0) }
        scroll.decelerationRate = .fast
        scroll.scrollsToTop = false
        shownWidth = width
        sizes = [
            scroll.observe(\.bounds) { [weak self] _, _ in self?.keepPage() },
            scroll.observe(\.frame) { [weak self] _, _ in self?.keepPage() },
            scroll.observe(\.contentSize) { [weak self] _, _ in self?.contentChanged() },
        ]
    }

    /// A rotation changes the width of every page. The point on screen stays on screen.
    private func keepPage() {
        guard width > 0 else { return }
        if scroll.isDragging { isRotated = false }
        let isResized = abs(width - shownWidth) > 0.5
        if isResized {
            shownWidth = width
            isRotated = true
            showPage()
        }
        let isMovedAway = isRotated && !isMoving && !UIAccessibility.isVoiceOverRunning && abs(scroll.contentOffset.x - CGFloat(at) * width) > 0.5
        // After a new width, Exact returns to the last page a finger settled on.
        if isMovedAway { DispatchQueue.main.async { [weak self] in self?.restorePage() } }
    }

    private var isMoving: Bool { clock.isRunning || scroll.isTracking || scroll.isDecelerating }

    private func restorePage() {
        if !isMoving { showPage() }
    }

    /// UIKit holds the offset inside the old content until the pages have their new width.
    private func contentChanged() {
        keepPage()
        let content = scroll.contentSize.width
        guard abs(content - shownContent) > 0.5 else { return }
        shownContent = content
        restorePage()
        watchZoom()
    }

    private func showPage() {
        guard at >= 0 else { return }
        spring.rest(at: [Double(CGFloat(at) * width)])
        scroll.contentOffset.x = CGFloat(spring.x[0])
    }

    /// `count` is how many points there are. When the agent adds or removes some, a point's page can move in the row.
    func changed(to next: Int, count: String, isByFinger: Bool) {
        let from = at
        let isRecounted = count != self.count
        guard next != from || isRecounted else { return watchZoom() }
        guard width > 0 else { return }
        at = next
        self.count = count
        if isRecounted { zooms = [:] }
        watchZoom()
        if isRecounted {
            clock.stop()
            showPage()
            if from >= 0 { rememberPage() }
            return
        }
        guard !isByFinger else { return }
        takeOver()
        if UIAccessibility.isReduceMotionEnabled {
            clock.stop()
            dissolve()
            showPage()
            rememberPage()
            return
        }
        if !clock.isRunning { spring.rest(at: [Double(scroll.contentOffset.x)]) }
        spring.target = [Double(CGFloat(next) * width)]
        clock.start()
    }

    /// A press moves the page even while a finger rests on the picture or a swipe still glides.
    private func takeOver() {
        if scroll.isTracking {
            scroll.panGestureRecognizer.isEnabled = false
            scroll.panGestureRecognizer.isEnabled = true
        }
        if scroll.isDecelerating { scroll.setContentOffset(scroll.contentOffset, animated: false) }
        ignoresFinger = scroll.isTracking
    }

    func end() {
        clock.stop()
        sizes = []
        zooms = [:]
    }

    private func tick(_ passed: Double) {
        guard !scroll.isDragging else { return clock.stop() }
        if !scroll.isTracking { ignoresFinger = false }
        let isHeld = scroll.isTracking && !ignoresFinger
        if isHeld {
            spring.x = [Double(scroll.contentOffset.x)]
            spring.speed = [0]
            return
        }
        let isStill = spring.step(passed)
        scroll.contentOffset.x = CGFloat(spring.x[0])
        guard isStill else { return }
        clock.stop()
        rememberPage()
    }

    /// Exact keeps the page a finger last settled on, and shows it again after a rotation. A press has to tell it too.
    private func rememberPage() {
        scroll.delegate?.scrollViewDidEndDragging?(scroll, willDecelerate: false)
    }

    // MARK: The words under a zoomed picture

    private var zooms: [ObjectIdentifier: [NSKeyValueObservation]] = [:]

    /// A zoomed picture covers the words below it, so they leave until it has its size back.
    private func watchZoom() {
        let n = at + 1
        guard let page = scroll.named("zoom-\(n)") else { return }
        let found = (page as? UIScrollView) ?? page.descendants(of: UIScrollView.self).first
        guard let found, zooms[ObjectIdentifier(found)] == nil else { return }
        let look: (UIScrollView) -> Void = { [weak self] view in self?.showWords(of: n, view.zoomScale < 1.02, under: view) }
        zooms[ObjectIdentifier(found)] = [found.observe(\.contentSize) { view, _ in look(view) }, found.observe(\.bounds) { view, _ in look(view) }]
        look(found)
    }

    private func showWords(of n: Int, _ isShown: Bool, under picture: UIView) {
        let end = picture.convert(picture.bounds, to: scroll).maxX
        for name in ["sides", "words"] {
            guard let part = scroll.named("\(name)-\(n)"), (part.alpha > 0.5) != isShown else { continue }
            let isBeside = part.convert(part.bounds, to: scroll).minX >= end
            if isBeside && !isShown { continue }
            // On the way out they wait until the picture has its size back.
            UIView.animate(withDuration: isShown ? 0.15 : 0.07, delay: isShown ? 0.25 : 0, options: [.beginFromCurrentState, .allowUserInteraction]) { part.alpha = isShown ? 1 : 0 }
        }
    }

    // MARK: Reduce Motion

    private weak var lastDissolve: UIView?

    /// The page on screen fades away over the next one, so the picture is never missing.
    private func dissolve() {
        guard let holder = scroll.superview, let shown = holder.snapshotView(afterScreenUpdates: false) else { return }
        lastDissolve?.removeFromSuperview()
        let over = UIView(frame: holder.bounds)
        over.isUserInteractionEnabled = false
        over.backgroundColor = sequence(first: holder, next: \.superview).lazy.compactMap(\.backgroundColor).first { $0.cgColor.alpha > 0.99 }
        over.layer.zPosition = 1
        over.addSubview(shown)
        holder.addSubview(over)
        lastDissolve = over
        UIView.animate(withDuration: 0.2, delay: 0, options: [.curveEaseInOut]) { over.alpha = 0 } completion: { _ in over.removeFromSuperview() }
    }
}
