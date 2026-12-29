import UIKit

/// The screen around Quick Look: its bar, and what covers it until the file shows. Quick Look joins only once it has a
/// file. Without one it makes the zoom a plain fade.
final class FileScreen: UINavigationController {
    private static let fade: TimeInterval = 0.2
    /// A file that comes sooner than this shows no spinner.
    private static let quiet: TimeInterval = 0.3

    /// Whether a drag to close hides the bar at once. iOS fades the bar itself as the drag goes on. Hiding it makes iOS
    /// lay out Quick Look again, which moves the pages of a PDF, since they start below the bar.
    var hidesBarInDrag = true
    private let cover = UIView()
    private let spinner = UIActivityIndicatorView(style: .medium)

    convenience init(title: String, close: UIBarButtonItem) {
        let empty = UIViewController()
        empty.navigationItem.title = title
        empty.navigationItem.leftBarButtonItem = close
        self.init(rootViewController: empty)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        cover.backgroundColor = .systemBackground
        cover.frame = view.bounds
        cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.insertSubview(cover, belowSubview: navigationBar)
        fill(cover, with: spinner)
        spinner.alpha = 0
        spinner.startAnimating()
        DispatchQueue.main.asyncAfter(deadline: .now() + FileScreen.quiet) { [weak self] in
            UIView.animate(withDuration: FileScreen.fade) { self?.spinner.alpha = 1 }
        }
    }

    func uncover(_ viewer: UIViewController) {
        setViewControllers([viewer], animated: false)
        UIView.animate(withDuration: FileScreen.fade) { self.cover.alpha = 0 } completion: { _ in self.cover.removeFromSuperview() }
    }

    func say(_ title: String, _ words: String) {
        spinner.removeFromSuperview()
        var problem = UIContentUnavailableConfiguration.empty()
        problem.text = title
        problem.secondaryText = words
        let label = UIContentUnavailableView(configuration: problem)
        fill(cover, with: label)
        label.alpha = 0
        UIView.animate(withDuration: FileScreen.fade) { label.alpha = 1 }
        UIAccessibility.post(notification: .screenChanged, argument: label)
    }

    private func fill(_ parent: UIView, with child: UIView) {
        child.frame = parent.bounds
        child.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        parent.addSubview(child)
    }

    /// A drag to close carries this whole screen, so the bar would move along with the picture.
    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        if isBeingDismissed, hidesBarInDrag { showBar(false) }
    }

    /// Also called when a drag to close is let go and the picture springs back.
    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        showBar(true)
    }

    private func showBar(_ isShown: Bool) {
        UIView.animate(withDuration: FileScreen.fade) { self.navigationBar.alpha = isShown ? 1 : 0 }
        if #available(iOS 26.0, *) { showBlurUnderBar(isShown, in: view) }
    }

    /// Quick Look's scroll view draws the blur under the bar itself, so the blur stays when the bar fades.
    @available(iOS 26.0, *)
    private func showBlurUnderBar(_ isShown: Bool, in view: UIView) {
        (view as? UIScrollView)?.topEdgeEffect.isHidden = !isShown
        for child in view.subviews { showBlurUnderBar(isShown, in: child) }
    }
}
