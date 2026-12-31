import UIKit

/// Holding a spot of a picture for a pin, and the pin under a finger.
extension DeckView {
    /// Off until the message to the agent says where a pin is.
    static let takesPins = false

    func takeHold() {
        guard Self.takesPins else { return }
        holdPress.addTarget(self, action: #selector(heldDown))
        holdPress.minimumPressDuration = 0.32
        holdPress.allowableMovement = 8
        holdPress.delegate = self
        pager.addGestureRecognizer(holdPress)
    }

    func takePin(of leaf: PictureLeaf) {
        guard Self.takesPins else { return }
        let drag = UIPanGestureRecognizer(target: self, action: #selector(pinDragged))
        leaf.pin.addGestureRecognizer(drag)
        let tap = UITapGestureRecognizer(target: self, action: #selector(pinTapped))
        leaf.pin.addGestureRecognizer(tap)
        for other in [pager.panGestureRecognizer, leaf.zoom.panGestureRecognizer, closeDrag] { other.require(toFail: drag) }
    }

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
}
