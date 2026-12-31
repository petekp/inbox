import UIKit
import UIKit.UIGestureRecognizerSubclass

/// What a finger that drags the page down holds.
struct PictureHold {
    /// The place on the picture under the finger, from its middle.
    let grip: CGVector
    let middle: CGPoint, size: CGSize
    let began: CGPoint
    let shade: Double, isCard: Double
}

/// Tells when a finger comes down or leaves, and takes nothing from the views under it.
final class TouchWatch: UIGestureRecognizer {
    var came: (UITouch?) -> Void = { _ in }
    var left: () -> Void = {}
    private var fingers = 0

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        if fingers == 0 { came(touches.first) }
        fingers += touches.count
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { lift(touches.count) }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { lift(touches.count) }

    private func lift(_ count: Int) {
        fingers = max(0, fingers - count)
        guard fingers == 0 else { return }
        left()
        state = .failed
    }

    override func reset() { fingers = 0 }
}

extension DeckView: UIGestureRecognizerDelegate {
    func takeTouches() {
        let watch = TouchWatch()
        watch.cancelsTouchesInView = false
        watch.delaysTouchesEnded = false
        watch.delegate = self
        watch.came = { [weak self] in self?.fingerCame($0) }
        watch.left = { [weak self] in self?.fingerLeft() }
        addGestureRecognizer(watch)

        let tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
        tap.cancelsTouchesInView = false
        tap.delegate = self
        tap.name = "tap"
        pager.addGestureRecognizer(tap)

        holdPress.addTarget(self, action: #selector(heldDown))
        holdPress.minimumPressDuration = 0.32
        holdPress.allowableMovement = 8
        holdPress.delegate = self
        pager.addGestureRecognizer(holdPress)
        tap.require(toFail: holdPress)

        edgeDrag.addTarget(self, action: #selector(dragged))
        edgeDrag.edges = .left
        edgeDrag.delegate = self
        addGestureRecognizer(edgeDrag)
        closeDrag.addTarget(self, action: #selector(dragged))
        closeDrag.maximumNumberOfTouches = 1
        closeDrag.delegate = self
        addGestureRecognizer(closeDrag)
        pager.panGestureRecognizer.require(toFail: edgeDrag)
    }

    func takePin(of leaf: PictureLeaf) {
        let drag = UIPanGestureRecognizer(target: self, action: #selector(pinDragged))
        leaf.pin.addGestureRecognizer(drag)
        let tap = UITapGestureRecognizer(target: self, action: #selector(pinTapped))
        leaf.pin.addGestureRecognizer(tap)
        for other in [pager.panGestureRecognizer, leaf.zoom.panGestureRecognizer, closeDrag] { other.require(toFail: drag) }
        leaf.zoom.panGestureRecognizer.require(toFail: edgeDrag)
    }

    // MARK: Which touches count

    func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        recognizer is TouchWatch
    }

    func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        guard recognizer === holdPress || recognizer.name == "tap" else { return true }
        guard let view = touch.view else { return true }
        if view is PicturePin { return false }
        guard view.isDescendant(of: calm) else { return true }
        guard recognizer !== holdPress else { return false }
        let isOnWords = pages.parts.allWords.contains { view.isDescendant(of: $0.1) }
        return isOnWords && !isOnButton(view)
    }

    private func isOnButton(_ view: UIView) -> Bool {
        var next: UIView? = view
        while let here = next, here !== calm {
            if here is UIControl || here.accessibilityTraits.contains(.button) { return true }
            next = here.superview
        }
        return false
    }

    override func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
        if recognizer === edgeDrag { return phase != .gone && !facts.isTyping }
        if recognizer === holdPress { return phase == .open && !facts.isTyping && !pager.isDragging }
        guard recognizer === closeDrag else { return true }
        let speed = closeDrag.velocity(in: self)
        let isDown = speed.y > 0 && speed.y > abs(speed.x) * 1.2
        guard phase != .gone, !facts.points.isEmpty else { return false }
        if phase == .leaving || phase == .opening { return isDown || phase == .leaving }
        guard isDown, leaf?.isZoomed != true, !turnClock.isRunning, !pager.isDragging else { return false }
        if facts.isTyping {
            say("leave-field")
            return false
        }
        let place = closeDrag.location(in: calm)
        let isInScrolledWords = pages.parts.words(at: here).map { words in
            words.convert(words.bounds, to: calm).contains(place) && ([words as? UIScrollView].compactMap { $0 } + words.descendants(of: UIScrollView.self)).contains { $0.contentOffset.y > 0.5 }
        } ?? false
        return !isInScrolledWords
    }

    // MARK: Turning

    private func fingerCame(_ touch: UITouch?) {
        pages.ticks.ready()
        // A button acts on the point the Contract has on screen.
        if touch?.view?.isDescendant(of: calm) == true { tellUntold() }
        dueTurn?.cancel()
        dueTurn = nil
        guard turnClock.isRunning else { return }
        turnClock.stop()
        isCaught = true
    }

    private func fingerLeft() {
        guard isCaught else { return }
        isCaught = false
        DispatchQueue.main.async { [self] in
            guard !pager.isDragging, !pager.isDecelerating, !turnClock.isRunning else { return }
            settleNear(speed: 0)
        }
    }

    func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
        isCaught = false
        if facts.isTyping { say("leave-field") }
    }

    func scrollViewWillEndDragging(_ scrollView: UIScrollView, withVelocity velocity: CGPoint, targetContentOffset target: UnsafeMutablePointer<CGPoint>) {
        let next = clamped(Int((target.pointee.x / pageWidth).rounded()))
        if next != here { ticksAt = next }
        tellPage(next)
    }

    func clamped(_ i: Int) -> Int { min(max(0, i), max(0, facts.points.count - 1)) }

    func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { turned() }

    func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate: Bool) {
        if !willDecelerate { turned() }
    }

    func turnTo(_ i: Int, speed: CGFloat = 0, isByHand: Bool = false) {
        if isByHand {
            if i != here { ticksAt = i }
            tellPage(i)
        } else {
            here = i
        }
        guard !UIAccessibility.isReduceMotionEnabled || isByHand else {
            UIView.transition(with: self, duration: 0.18, options: [.transitionCrossDissolve, .allowUserInteraction]) { self.pager.contentOffset.x = self.pageX(i) }
            return turned()
        }
        turn = Spring([pager.contentOffset.x], near: 0.3)
        turn.speed = [speed]
        turn.stiffness = 210
        turn.damping = 28
        turn.target = [pageX(i)]
        turnClock.start()
    }

    func turnOn(_ passed: Double) {
        let isDone = turn.step(min(Self.longestStep, passed))
        pager.contentOffset.x = turn.x[0]
        guard isDone else { return }
        turnClock.stop()
        turned()
    }

    private func settleNear(speed: CGFloat) {
        turnTo(clamped(Int(progress.rounded())), speed: speed, isByHand: true)
    }

    private func turned() {
        for (i, leaf) in leaves where i != here { leaf.zoomOut(isAnimated: false) }
        tellUntold()
        showCalm()
        tellBare()
        setNeedsLayout()
    }

    // MARK: Zooming

    func zoomBegan(_ leaf: PictureLeaf) {
        leaf.sharpen()
        showCalm()
    }

    func zoomEnded(_ leaf: PictureLeaf, isZoomed: Bool) {
        if !isZoomed { isBareByTap = false }
        showCalm()
        tellBare()
    }

    func hasPage(beside i: Int, onRight: Bool) -> Bool { facts.points.indices.contains(onRight ? i + 1 : i - 1) }

    func handOver(_ over: CGFloat) { pager.contentOffset.x = pageX(here) + over }

    func endHandOver(speed: CGFloat) {
        let over = pager.contentOffset.x - pageX(here)
        let isTurned = abs(over) > pageWidth * 0.4 || (abs(speed) > 300 && speed * over > 0)
        turnTo(clamped(isTurned ? here + (over > 0 ? 1 : -1) : here), speed: speed, isByHand: true)
    }

    // MARK: Hiding the words and buttons

    var isBare: Bool {
        let isZooming = leaf.map { $0.isZoomed || $0.isPinched } ?? false
        return !facts.isTyping && (isBareByTap || isZooming)
    }

    /// The fade starts on the frame of the first tap, and starts slowly, so that a second tap finds the page as it was.
    func showCalm(isTap: Bool = false) {
        guard phase == .open else { return }
        let isBare = isBare
        let pinAlpha: CGFloat = isBareByTap && !facts.isTyping ? 0 : 1
        calm.isUserInteractionEnabled = !isBare
        UIView.animate(withDuration: isBare ? (isTap ? 0.26 : 0.12) : 0.18, delay: 0, options: [isBare && isTap ? .curveEaseIn : .curveEaseOut, .beginFromCurrentState, .allowUserInteraction]) {
            self.calm.alpha = isBare ? 0 : 1
            self.veil.setBare(isBare)
            self.leaf?.pin.alpha = pinAlpha
        }
    }

    func tellBare() {
        guard saidBare != isBare else { return }
        saidBare = isBare
        say("bare:\(isBare ? 1 : 0)")
    }

    // MARK: Taps

    @objc private func tapped(_ tap: UITapGestureRecognizer) {
        guard phase == .open || phase == .opening else { return }
        let place = tap.location(in: self)
        let now = CACurrentMediaTime()
        if let first = firstTap, now - first.time < Self.doubleTap, hypot(place.x - first.place.x, place.y - first.place.y) < 48 {
            firstTap = nil
            return okay(at: place)
        }
        if facts.isTyping { return say("leave-field") }
        if let leaf, leaf.isZoomed {
            firstTap = nil
            isBareByTap = false
            leaf.zoomOut()
            showCalm()
            return tellBare()
        }
        firstTap = (now, place)
        isBareByTap.toggle()
        showCalm(isTap: true)
        guard isBareByTap else { return tellBare() }
        // The status bar goes with a redraw of the page, which waits until no second tap can come.
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.doubleTap) { [weak self] in self?.tellBare() }
    }

    private static let doubleTap = 0.28

    private func okay(at place: CGPoint) {
        isBareByTap.toggle()
        showCalm()
        guard let point, let leaf, point.canOk || point.mark == "ok" else { return }
        OkMark.land(on: leaf, at: convert(place, to: leaf))
        guard point.mark != "ok" else { return pages.ticks.okayed() }
        okTicked = here
        tickOk()
        tellUntold()
        say("ok:\(here)")
    }

    private func tickOk() {
        let isLast = facts.points.enumerated().allSatisfy { $0.offset == here || $0.element.isAnswered }
        if isLast { pages.ticks.lastAnswered() } else { pages.ticks.okayed() }
    }

    /// An OK has reached the page. One from the button has no mark or haptic yet.
    func okayed() {
        defer { DispatchQueue.main.async { self.okTicked = nil } }
        guard okTicked != here else { return }
        tickOk()
        guard let leaf, leaf.hasPicture else { return }
        let seen = leaf.shownRect.intersection(leaf.bounds)
        OkMark.land(on: leaf, at: CGPoint(x: seen.midX, y: seen.midY))
    }

    // MARK: The pin

    @objc private func heldDown(_ press: UILongPressGestureRecognizer) {
        guard let leaf else { return }
        let place = press.location(in: leaf)
        switch press.state {
        case .began:
            guard let spot = leaf.spot(at: place) else {
                press.state = .cancelled
                return
            }
            leaf.pin.alpha = 1
            leaf.pin.hold(at: spot)
            leaf.placePin()
            pages.ticks.pinLanded()
        case .changed:
            guard let spot = leaf.spot(at: place, isInside: false) else { return }
            leaf.pin.hold(at: spot)
            leaf.placePin()
        case .ended:
            leaf.pin.letGo()
            tellUntold()
            if let spot = leaf.pin.spot { say("pin:\(here):\(spot.text)") }
        case .cancelled, .failed:
            leaf.pin.letGo()
            leaf.pin.show(leaf.point.spot)
            leaf.placePin()
        default: return
        }
    }

    @objc private func pinDragged(_ drag: UIPanGestureRecognizer) {
        guard let leaf, let pin = drag.view as? PicturePin, pin === leaf.pin else { return }
        // The finger holds the pin where it took it, not by its tip.
        let tip = drag.state == .began ? pin.tip(in: leaf) : nil
        if let tip { pin.took = CGVector(dx: tip.x - drag.location(in: leaf).x, dy: tip.y - drag.location(in: leaf).y) }
        let place = CGPoint(x: drag.location(in: leaf).x + pin.took.dx, y: drag.location(in: leaf).y + pin.took.dy)
        if let spot = leaf.spot(at: place, isInside: false) {
            pin.hold(at: spot)
            leaf.placePin()
        }
        guard drag.state == .ended || drag.state == .cancelled else { return }
        pin.letGo()
        if let spot = pin.spot { say("spot:\(here):\(spot.text)") }
        if facts.isTyping { makeRoom(for: 0.25, curve: 7) }
    }

    @objc private func pinTapped() {
        tellUntold()
        if !facts.isTyping { say("comment:\(here)") }
    }

    // MARK: Dragging the page closed

    private static let closes: CGFloat = 110

    @objc private func dragged(_ drag: UIPanGestureRecognizer) {
        let place = drag.location(in: self)
        switch drag.state {
        case .began: take(at: place, drag)
        case .changed: carry(to: place)
        case .ended, .cancelled:
            guard let hold, phase == .held else { return }
            self.hold = nil
            let speed = drag.velocity(in: self)
            let moved = CGVector(dx: place.x - hold.began.x, dy: place.y - hold.began.y)
            let far = drag === edgeDrag ? moved.dx : moved.dy
            let fast = drag === edgeDrag ? speed.x : speed.y
            let isClosing = drag.state == .ended && (fast > 600 || (far > Self.closes && fast > -200))
            flight.speed[0] = Double(speed.x)
            flight.speed[1] = Double(speed.y)
            if isClosing {
                say("back")
                leave()
            } else {
                if facts.leaving != "" { say("stay") }
                comeBack()
            }
        default: return
        }
    }

    private func take(at place: CGPoint, _ drag: UIPanGestureRecognizer) {
        guard phase != .gone else { return }
        if phase == .open {
            flight.rest(at: [bounds.midX, bounds.midY, bounds.width, bounds.height, 0, 300, 300, 300].map { Double($0) })
            liftLeaf()
        }
        flightClock.stop()
        phase = .held
        hasTickedClose = false
        let shape = shape
        let moved = drag.translation(in: self)
        let began = CGPoint(x: place.x - moved.x, y: place.y - moved.y)
        hold = PictureHold(
            grip: CGVector(dx: (began.x - shape.middle.x) / shape.size.width, dy: (began.y - shape.middle.y) / shape.size.height),
            middle: shape.middle, size: shape.size, began: began, shade: flight.x[5], isCard: flight.x[4]
        )
        if card != nil, let stack = pages.stack(for: row, in: self) {
            outStack = stack
            stack.takeFront(out: true)
        }
        carry(to: place)
    }

    private func carry(to place: CGPoint) {
        guard let hold, phase == .held else { return }
        let far = hypot(place.x - hold.began.x, place.y - hold.began.y)
        let scale = 1 - 0.36 * (1 - exp(-far / 380))
        let size = CGSize(width: hold.size.width * scale, height: hold.size.height * scale)
        let middle = CGPoint(x: place.x - hold.grip.dx * size.width, y: place.y - hold.grip.dy * size.height)
        let isCard = max(hold.isCard, 300 * Double(min(1, far / 180)))
        let shade = hold.shade * Double(1 - 0.72 * min(1, far / 320))
        let calm = 300 * Double(max(0, 1 - far / 90))
        flight.rest(at: [Double(middle.x), Double(middle.y), Double(size.width), Double(size.height), isCard, shade, calm, 300])
        drawFlight()
        let isPast = far > Self.closes
        if isPast, !hasTickedClose { pages.ticks.wouldClose() }
        hasTickedClose = isPast || (hasTickedClose && far > Self.closes - 24)
    }
}
