import UIKit

/// Opens the page out of its row and closes it back. A finger can hold the page, and let it go again.
final class PointsStage: NSObject, UIGestureRecognizerDelegate {
    let card = PointsCard()
    /// Presses that the page makes: Back, and the one that says the page has left the screen.
    var back: ExactElement?
    var gone: ExactElement?
    var at = 0
    weak var pager: UIScrollView? {
        didSet { if pager !== oldValue { pager?.panGestureRecognizer.require(toFail: edge) } }
    }

    private enum Phase { case none, waiting, opening, open, held, leaving, fading }

    private weak var stage: UIView?
    private var phase = Phase.none
    /// The id of the page's row in the list.
    private var name = ""
    private var row: PointsRow?
    private var spring = Spring([0, 0, 0, 0], near: 0.5)
    private let clock = FrameClock()
    private var waited = 0.0
    /// Whether the page has its first layout and was on screen.
    private var hasOpened = false
    private var grip = CGPoint.zero
    private var gripCard: [Double] = []
    private lazy var down = UIPanGestureRecognizer(target: self, action: #selector(dragged))
    private lazy var edge: UIScreenEdgePanGestureRecognizer = {
        let edge = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(dragged))
        edge.edges = .left
        return edge
    }()

    private static let closeAfter = 170.0
    private static let closeSpeed = 600.0
    private static let fadeTime = 0.16
    /// How long the page waits for its picture before it opens without it.
    private static let longestWait = 0.25

    override init() {
        super.init()
        clock.tick = { [weak self] in self?.tick($0) }
        card.pane.escaped = { [weak self] in self?.back?.click() }
    }

    private var size: CGSize { stage?.bounds.size ?? .zero }
    private var full: [Double] { [0, 0, size.width, size.height] }

    func changed(_ view: UIView, row name: String, label: String, isLeaving: Bool, in window: UIWindow?) {
        if name != "" { self.name = name }
        view.accessibilityContainerType = .semanticGroup
        view.accessibilityLabel = label
        if stage !== view {
            end()
            stage = view
            phase = .waiting
            hasOpened = false
            waited = 0
            // Exact paints no words in a view it takes for hidden.
            view.alpha = 0.011
            view.accessibilityViewIsModal = true
            down.maximumNumberOfTouches = 1
            down.delegate = self
            edge.delegate = self
            view.addGestureRecognizer(down)
            view.addGestureRecognizer(edge)
            row = window.flatMap { PointsRow(shown: self.name, in: $0) }
            coverRow(in: window)
            clock.start()
            return
        }
        if isLeaving {
            leave()
        } else if phase == .leaving || phase == .fading {
            view.isUserInteractionEnabled = true
            view.accessibilityViewIsModal = true
            comeBack()
        }
    }

    /// The list can change the row while the page waits for its picture, so the row's words stay on screen as they were.
    private func coverRow(in window: UIWindow?) {
        guard !UIAccessibility.isReduceMotionEnabled, let row, let window else { return }
        row.words.isUserInteractionEnabled = false
        window.addSubview(row.words)
        row.hide()
    }

    /// Opens the page again while it is on its way out.
    private func comeBack() {
        if phase == .leaving {
            phase = .opening
            open(with: spring.speed)
        } else if hasOpened {
            phase = .open
            card.fill(size)
            UIView.animate(withDuration: Self.fadeTime, delay: 0, options: [.curveEaseOut, .allowUserInteraction, .beginFromCurrentState]) { [stage] in stage?.alpha = 1 }
        } else {
            phase = .waiting
            clock.start()
        }
    }

    func end() {
        clock.stop()
        letListScroll()
        row?.end()
        row = nil
        phase = .none
        stage = nil
    }

    // MARK: Opening and closing

    private func open() {
        guard let stage else { return }
        card.ready(in: stage)
        hasOpened = true
        if let pager { pager.delegate?.scrollViewDidScroll?(pager) }
        holdListScroll()
        UIAccessibility.post(notification: .screenChanged, argument: back?.view)
        guard !UIAccessibility.isReduceMotionEnabled, let row else {
            self.row?.end()
            self.row = nil
            phase = .open
            clock.stop()
            stage.alpha = 0
            UIView.animate(withDuration: Self.fadeTime, delay: 0, options: [.curveEaseOut, .allowUserInteraction]) { stage.alpha = 1 }
            return
        }
        stage.alpha = 1
        card.pane.addSubview(row.words)
        row.hide()
        card.measure(page: at, isZoomed: isZoomed, in: size)
        phase = .opening
        spring.rest(at: Self.values(row.box))
        card.draw(spring.x, from: row, in: size)
        open(with: [0, 0, 0, 0])
    }

    private func open(with speed: [Double]) {
        spring.speed = speed
        spring.target = full
        spring.pull = [1, 1, 1, 1]
        spring.stiffness = 340
        spring.damping = 35
        clock.start()
    }

    private func leave() {
        let isOnItsWay = phase == .leaving || phase == .fading
        guard !isOnItsWay, let stage else { return }
        stage.isUserInteractionEnabled = false
        stage.accessibilityViewIsModal = false
        if UIAccessibility.isReduceMotionEnabled || phase == .waiting { return fade() }
        if phase == .open { spring.rest(at: full) }
        phase = .leaving
        clock.stop()
        // The row draws "Sending" in the same update that starts the close.
        DispatchQueue.main.async { [weak self] in
            guard let self, self.phase == .leaving else { return }
            self.takeRow()
            guard let row = self.row else { return self.fade() }
            self.spring.target = Self.values(row.box)
            // The top edge and the height get to their ends sooner than the rest, so no tall card covers the rows beside its own.
            self.spring.pull = [1, 2.2, 1, 2.4]
            self.spring.stiffness = 300
            self.spring.damping = 32
            self.clock.start()
        }
    }

    private func fade() {
        phase = .fading
        clock.stop()
        row?.end()
        row = nil
        UIView.animate(withDuration: Self.fadeTime, delay: 0, options: [.curveEaseIn, .beginFromCurrentState]) { [stage] in stage?.alpha = 0 } completion: { [weak self, weak stage] _ in
            guard let self, self.phase == .fading, self.stage === stage else { return }
            self.finish()
        }
    }

    private func finish() {
        clock.stop()
        letListScroll()
        row?.end()
        row = nil
        stage?.isHidden = true
        gone?.click()
        let listed = stage?.window.flatMap { PointsRow.find(name, in: $0) }
        let first = listed?.descendants(of: UIView.self).first { $0.isAccessibilityElement }
        UIAccessibility.post(notification: .screenChanged, argument: first ?? listed)
    }

    /// Takes the row as its list has it now, to close into.
    private func takeRow() {
        row?.end()
        row = stage.flatMap { PointsRow(listed: name, in: $0) }
        guard let row else { return }
        // The words show only near the row's own size, and the next frame says how much.
        row.words.alpha = 0
        card.pane.addSubview(row.words)
        row.hide()
        card.measure(page: at, isZoomed: isZoomed, in: size)
    }

    private static func values(_ box: CGRect) -> [Double] { [box.minX, box.minY, box.width, box.height].map(Double.init) }

    // MARK: The status bar

    private var stilled: [UIScrollView] = []

    /// A tap on the status bar scrolls the list under the page to its top, unless the list is told not to.
    private func holdListScroll() {
        guard let stage, let window = stage.window else { return }
        stilled = window.descendants(of: UIScrollView.self).filter { $0.scrollsToTop && !$0.isDescendant(of: stage) }
        for scroll in stilled { scroll.scrollsToTop = false }
    }

    private func letListScroll() {
        for scroll in stilled { scroll.scrollsToTop = true }
        stilled = []
    }

    // MARK: Frames

    private func tick(_ passed: Double) {
        if phase == .waiting {
            waited += passed
            let isReady = card.isLaidOut && (card.hasPicture(at: at) || waited > Self.longestWait)
            if isReady { open() }
            return
        }
        if phase == .opening { spring.target = full }
        if phase == .leaving, let stage {
            // The list can move while the page is on its way, and the row can leave it.
            let isNearRow = PointsCard.share(spring.x, from: row, in: size) < 0.5
            let isListed = row?.follow(in: stage, showsWords: isNearRow) ?? false
            if !isListed { takeRow() }
            guard let row else { return fade() }
            spring.target = Self.values(row.box)
        }
        let isStill = spring.step(passed)
        if isStill, phase == .opening { card.fill(size) } else { card.draw(spring.x, from: row, in: size) }
        guard isStill else { return }
        clock.stop()
        if phase == .leaving { finish() } else { phase = .open }
    }

    // MARK: By hand

    private var isZoomed: Bool {
        guard let zoom = pager?.named("zoom-\(at + 1)") else { return false }
        return ([zoom] + zoom.descendants(of: UIView.self)).contains { (($0 as? UIScrollView)?.zoomScale ?? 1) > 1.01 }
    }

    private var isTyping: Bool { card.foot?.descendants(of: UITextView.self).contains { $0.isFirstResponder } ?? false }

    private var isBetweenPages: Bool {
        guard let pager, pager.bounds.width > 0 else { return false }
        return abs(pager.contentOffset.x - CGFloat(at) * pager.bounds.width) > 1
    }

    /// Whether the finger is on words that are scrolled, which it scrolls back first.
    private func isReading(at spot: CGPoint) -> Bool {
        guard let stage, let words = pager?.named("words-\(at + 1)") else { return false }
        let isOnWords = words.bounds.contains(stage.convert(spot, to: words))
        return isOnWords && ([words] + words.descendants(of: UIView.self)).contains { (($0 as? UIScrollView)?.contentOffset.y ?? 0) > 1 }
    }

    func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        let isShown = phase == .open || phase == .opening
        guard isShown, !isTyping else { return false }
        if gesture === edge { return true }
        guard gesture === down, let stage, !isZoomed, !isBetweenPages else { return false }
        let moved = down.translation(in: stage)
        let now = down.location(in: stage)
        let began = CGPoint(x: now.x - moved.x, y: now.y - moved.y)
        let isInFoot = card.foot.map { began.y > $0.frame.minY } ?? false
        return !isInFoot && !isReading(at: began) && moved.y > abs(moved.x)
    }

    /// The pictures scroll only once it is clear that the finger does not take the page down.
    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool {
        guard gesture === down, let view = other.view, let middle = card.middle else { return false }
        return other is UIPanGestureRecognizer && view.isDescendant(of: middle)
    }

    @objc private func dragged(_ gesture: UIPanGestureRecognizer) {
        guard let stage else { return }
        switch gesture.state {
        case .began:
            if phase == .open { spring.rest(at: full) }
            clock.stop()
            if row == nil || phase == .open { takeRow() }
            phase = .held
            gripCard = spring.x
            grip = gesture.location(in: stage)
            gesture.setTranslation(.zero, in: stage)
        case .changed where phase == .held:
            spring.x = held(gesture.translation(in: stage), by: gesture)
            card.draw(spring.x, from: row, in: size)
        case .ended, .cancelled, .failed:
            guard phase == .held else { return }
            letGo(gesture, isEnded: gesture.state == .ended)
        default: break
        }
    }

    private func held(_ moved: CGPoint, by gesture: UIPanGestureRecognizer) -> [Double] {
        let (mx, my) = (Double(moved.x), Double(moved.y))
        let distance = gesture === edge ? max(0, mx) : max(0, my)
        let scale = 1 - 0.32 * (1 - exp(-distance / 420))
        let (gx, gy) = (Double(grip.x), Double(grip.y))
        let left = gx + mx - (gx - gripCard[0]) * scale
        let up = gy + (my < 0 && gesture !== edge ? my * 0.25 : my) - (gy - gripCard[1]) * scale
        return [left, up, gripCard[2] * scale, gripCard[3] * scale]
    }

    private func letGo(_ gesture: UIPanGestureRecognizer, isEnded: Bool) {
        let thrown = gesture.velocity(in: stage)
        let moved = gesture.translation(in: stage)
        let along = Double(gesture === edge ? thrown.x : thrown.y)
        let distance = Double(gesture === edge ? moved.x : moved.y)
        let closes = isEnded && (along > Self.closeSpeed || (distance > Self.closeAfter && along > -200))
        spring.speed = [Double(thrown.x), Double(thrown.y), 0, 0]
        if closes {
            back?.click()
            leave()
            return
        }
        if UIAccessibility.isReduceMotionEnabled {
            spring.rest(at: full)
            phase = .open
            card.fill(size)
        } else {
            phase = .opening
            open(with: spring.speed)
        }
    }
}
