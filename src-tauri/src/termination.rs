//! macOS asks the app delegate before it terminates the app: the Quit menu
//! item (⌘Q), Dock → Quit, logging out and `quit app` all go through
//! `applicationShouldTerminate:`. tao doesn't answer it, so the app would exit
//! without letting the page save. Bookloom answers "later" and asks each
//! window to close; the page saves a paragraph that is still being edited
//! before it lets its window close. The termination continues once the last
//! window has closed.

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Runtime};

pub struct Termination {
    held: AtomicBool,
    allow: Box<dyn Fn() + Send + Sync>,
}

impl Termination {
    pub fn new(allow: impl Fn() + Send + Sync + 'static) -> Self {
        Self {
            held: AtomicBool::new(false),
            allow: Box::new(allow),
        }
    }

    /// Starts closing the windows. Returns false when no window is open and
    /// the app may terminate right away.
    pub fn hold<R: Runtime>(&self, app: &AppHandle<R>) -> bool {
        use tauri::Manager;
        let windows = app.webview_windows();
        if windows.is_empty() {
            return false;
        }
        self.held.store(true, Ordering::SeqCst);
        for window in windows.values() {
            let _ = window.close();
        }
        true
    }

    /// Lets a held termination continue, once. Returns false when none was
    /// held, so an ordinary exit goes ahead.
    pub fn release(&self) -> bool {
        let held = self.held.swap(false, Ordering::SeqCst);
        if held {
            (self.allow)();
        }
        held
    }
}

#[cfg(target_os = "macos")]
pub use appkit::{allow, install, on_run_event};

#[cfg(target_os = "macos")]
mod appkit {
    use super::Termination;
    use block2::RcBlock;
    use objc2::runtime::{AnyObject, Imp, Sel};
    use objc2::{class, ffi, msg_send, sel};
    use objc2_core_foundation::{
        kCFRunLoopCommonModes, CFAbsoluteTimeGetCurrent, CFRunLoop, CFRunLoopTimer,
    };
    use std::sync::OnceLock;
    use tauri::{AppHandle, Manager, RunEvent};

    // NSApplicationTerminateReply
    const TERMINATE_NOW: usize = 1;
    const TERMINATE_LATER: usize = 2;

    /// A held termination continues after this many seconds even if a window
    /// is still open, so a stalled page can't block logging out. The page
    /// gives up saving after 10 s.
    const GRACE: f64 = 15.0;

    static APP: OnceLock<AppHandle> = OnceLock::new();

    /// Adds `applicationShouldTerminate:` to tao's app delegate. Returns false
    /// when the delegate already answers it.
    pub fn install(app: &AppHandle) -> bool {
        let _ = APP.set(app.clone());
        let selector = sel!(applicationShouldTerminate:);
        unsafe {
            let ns_app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
            let delegate: *mut AnyObject = msg_send![ns_app, delegate];
            if delegate.is_null() {
                return false;
            }
            let answered: bool = msg_send![delegate, respondsToSelector: selector];
            if answered {
                return false;
            }
            let imp = std::mem::transmute::<
                extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject) -> usize,
                Imp,
            >(should_terminate);
            let class = ffi::object_getClass(delegate) as *mut _;
            ffi::class_addMethod(class, selector, imp, c"Q@:@".as_ptr()).as_bool()
        }
    }

    extern "C-unwind" fn should_terminate(_: &AnyObject, _: Sel, _: *mut AnyObject) -> usize {
        let Some(app) = APP.get() else {
            return TERMINATE_NOW;
        };
        let Some(termination) = app.try_state::<Termination>() else {
            return TERMINATE_NOW;
        };
        if !termination.hold(app) {
            return TERMINATE_NOW;
        }
        let app = app.clone();
        after(GRACE, move || {
            app.state::<Termination>().release();
        });
        TERMINATE_LATER
    }

    /// Answers the held `applicationShouldTerminate:`. AppKit then calls
    /// `applicationWillTerminate:`, which runs tao's event callback, so the
    /// answer waits until the current callback has returned.
    pub fn allow() {
        after(0.0, || unsafe {
            let ns_app: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
            let () = msg_send![ns_app, replyToApplicationShouldTerminate: true];
        });
    }

    /// Runs `work` on the main run loop after `seconds`. While the reply is
    /// pending AppKit runs the loop in its modal panel mode, which the common
    /// modes include; the main dispatch queue may not run then.
    fn after(seconds: f64, work: impl Fn() + 'static) {
        let block = RcBlock::new(move |_: *mut CFRunLoopTimer| work());
        let fire = CFAbsoluteTimeGetCurrent() + seconds;
        let timer = unsafe { CFRunLoopTimer::with_handler(None, fire, 0.0, 0, 0, Some(&block)) };
        if let (Some(run_loop), Some(timer)) = (CFRunLoop::main(), timer) {
            run_loop.add_timer(Some(&timer), unsafe { kCFRunLoopCommonModes });
        }
    }

    /// The last window has closed while macOS waits to terminate the app.
    /// macOS finishes terminating instead of the event loop exiting on its own.
    pub fn on_run_event(app: &AppHandle, event: RunEvent) {
        if let RunEvent::ExitRequested {
            code: None, api, ..
        } = event
        {
            if app.state::<Termination>().release() {
                api.prevent_exit();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Termination;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{mpsc, Arc};
    use tauri::test::{mock_builder, mock_context, noop_assets};
    use tauri::{RunEvent, WebviewWindowBuilder, WindowEvent};

    fn counting() -> (Arc<AtomicUsize>, Termination) {
        let allowed = Arc::new(AtomicUsize::new(0));
        let counter = allowed.clone();
        let termination = Termination::new(move || {
            counter.fetch_add(1, Ordering::SeqCst);
        });
        (allowed, termination)
    }

    #[test]
    fn terminating_waits_until_each_window_has_closed() {
        let app = mock_builder().build(mock_context(noop_assets())).unwrap();
        WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let (allowed, termination) = counting();
        let (sender, receiver) = mpsc::channel();
        let counter = allowed.clone();
        app.run_return(move |app, event| match event {
            RunEvent::Ready => {
                assert!(termination.hold(app));
                sender.send("held".into()).unwrap();
            }
            RunEvent::WindowEvent {
                label,
                event: WindowEvent::CloseRequested { .. },
                ..
            } => {
                let count = counter.load(Ordering::SeqCst);
                sender
                    .send(format!("close {label}, allowed {count}"))
                    .unwrap();
            }
            RunEvent::ExitRequested { code: None, .. } => {
                let released = termination.release();
                sender
                    .send(format!("last window closed, released {released}"))
                    .unwrap();
            }
            _ => {}
        });
        let events: Vec<String> = receiver.try_iter().collect();
        assert_eq!(
            events,
            [
                "held",
                "close main, allowed 0",
                "last window closed, released true"
            ]
        );
        assert_eq!(allowed.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn terminating_without_windows_goes_ahead_right_away() {
        let app = mock_builder().build(mock_context(noop_assets())).unwrap();
        let (allowed, termination) = counting();
        assert!(!termination.hold(app.handle()));
        assert!(!termination.release());
        assert_eq!(allowed.load(Ordering::SeqCst), 0);
    }

    // The last window closing and the grace timer may both release it.
    #[test]
    fn a_held_termination_is_allowed_once() {
        let app = mock_builder().build(mock_context(noop_assets())).unwrap();
        WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        let (allowed, termination) = counting();
        assert!(termination.hold(app.handle()));
        assert!(termination.release());
        assert!(!termination.release());
        assert_eq!(allowed.load(Ordering::SeqCst), 1);
    }
}
