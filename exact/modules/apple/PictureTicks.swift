import UIKit

/// The haptics of the page of pictures, as the table in `docs/plans/several-points.md` lists them.
final class PictureTicks {
    private let turned = UISelectionFeedbackGenerator()
    private let limit = UIImpactFeedbackGenerator(style: .rigid)
    private let pin = UIImpactFeedbackGenerator(style: .medium)
    private let light = UIImpactFeedbackGenerator(style: .light)
    private let done = UINotificationFeedbackGenerator()

    /// Wakes the haptics as a finger comes down, so that each one plays on its own frame.
    func ready() {
        turned.prepare()
        limit.prepare()
        pin.prepare()
        light.prepare()
        done.prepare()
    }

    func pageSettled() { turned.selectionChanged() }
    func zoomLimit() { limit.impactOccurred(intensity: 0.6) }
    func keptComment() { limit.impactOccurred(intensity: 0.6) }
    func pinLanded() { pin.impactOccurred() }
    func okayed() { light.impactOccurred() }
    func lastAnswered() { done.notificationOccurred(.success) }
    func sent() { done.notificationOccurred(.success) }
    func wouldClose() { light.impactOccurred(intensity: 0.7) }
}
