import React, { useEffect, useState } from "react";
import {
  BrowserRouter as Router,
  Routes,
  Route,
  Navigate,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { Loader2 } from "lucide-react";
import { ThemeProvider } from "./context/ThemeContext";
import { SidebarProvider, useSidebar } from "./context/SidebarContext";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ToastProvider } from "./context/ToastContext";
import {
  DashboardLoadingProvider,
  useDashboardLoading,
} from "./context/DashboardLoadingContext";

// Setup fetch interceptor BEFORE any other imports that might use fetch
import { setupFetchInterceptor } from "./utils/fetchInterceptor";
setupFetchInterceptor();

// Initialize UI logger (auto-initializes on import)
import "./utils/uiLogger";

import ConfigEditor from "./components/ConfigEditor";
import LogViewer from "./components/LogViewer";
import Dashboard from "./components/Dashboard";
import GalleryHub from "./components/GalleryHub";
import AssetsManager from "./components/AssetsManager";
import ManualAssets from "./components/ManualAssets";
import MediuxPage from "./components/MediuxPage";
import TpdbPage from "./components/TpdbPage";
import AssetTitleReviewPage from "./components/AssetTitleReviewPage";
import About from "./components/About";
import HowItWorks from "./components/HowItWorks";
import AutoTriggers from "./components/AutoTriggers";
import SchedulerSettings from "./components/SchedulerSettings";
import RunModes from "./components/RunModes";
import AssetOverview from "./components/AssetOverview";
import ImageQuarantine from "./components/ImageQuarantine";
import RuntimeHistory from "./components/RuntimeHistory";
import PlexExport from "./components/PlexExport";
import JellyfinEmbyExport from "./components/JellyfinEmbyExport";
import LogoBrowser from "./components/LogoBrowser";
import CollectionExplorer from "./components/CollectionExplorer";
import Sidebar from "./components/Sidebar";
import TopNavbar from "./components/TopNavbar";
import GlobalSearchModal from "./components/GlobalSearchModal";
import LoginScreen from "./components/LoginScreen";
import LoadingScreen from "./components/LoadingScreen";
import TestGallery from "./components/TestGallery";
import QueueView from "./components/QueueView";
import Blueprints from "./components/Blueprints";
import OnboardingModal from "./components/OnboardingModal";
import DynamicOverlays from "./components/DynamicOverlays";
import WhatsNewModal from "./components/WhatsNewModal";

function AppContent() {
  const { isCollapsed } = useSidebar();
  const navigate = useNavigate();
  const { isAuthenticated, loading, login, isAuthEnabled } = useAuth();
  const { isDashboardFullyLoaded, resetLoading } = useDashboardLoading();
  const location = useLocation();
  const [showLoadingScreen, setShowLoadingScreen] = useState(false);
  const [hasLoggedIn, setHasLoggedIn] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [onboardingChecked, setOnboardingChecked] = useState(false);
  const [whatsNewData, setWhatsNewData] = useState(null);
  const hasShownStartupScreen = React.useRef(false);
  const hasCheckedWhatsNew = React.useRef(false);
  const isDashboardRoute =
    location.pathname === "/" || location.pathname === "/dashboard";

  // Scroll to top on route change
  useEffect(() => {
    window.scrollTo(0, 0);

    // Reset dashboard loading state when navigating away from dashboard
    if (!isDashboardRoute) {
      resetLoading();
    }
  }, [location.pathname, isDashboardRoute, resetLoading]);

  // Global scrollbar visibility management
  useEffect(() => {
    const updateScrollbarVisibility = () => {
      const hideScrollbars = localStorage.getItem("hide_scrollbars");
      const shouldHide = hideScrollbars ? JSON.parse(hideScrollbars) : false;

      console.log(
        "App.jsx: Updating scrollbar visibility, shouldHide:",
        shouldHide
      );
      console.log("App.jsx: Current body classes:", document.body.className);
      console.log(
        "App.jsx: Current html classes:",
        document.documentElement.className
      );

      if (shouldHide) {
        document.body.classList.add("hide-scrollbars");
        document.documentElement.classList.add("hide-scrollbars");
        console.log("App.jsx: Added hide-scrollbars class to body and html");
      } else {
        document.body.classList.remove("hide-scrollbars");
        document.documentElement.classList.remove("hide-scrollbars");
        console.log(
          "App.jsx: Removed hide-scrollbars class from body and html"
        );
      }

      console.log("App.jsx: New body classes:", document.body.className);
      console.log(
        "App.jsx: New html classes:",
        document.documentElement.className
      );
    };

    // Initial check
    console.log("App.jsx: Setting up scrollbar visibility management");
    updateScrollbarVisibility();

    // Listen for storage changes (including from Dashboard component)
    window.addEventListener("storage", updateScrollbarVisibility);

    // Custom event for same-window updates
    const handleScrollbarToggle = () => {
      console.log("App.jsx: Received scrollbarToggle event");
      updateScrollbarVisibility();
    };
    window.addEventListener("scrollbarToggle", handleScrollbarToggle);

    return () => {
      window.removeEventListener("storage", updateScrollbarVisibility);
      window.removeEventListener("scrollbarToggle", handleScrollbarToggle);
      // Clean up classes on unmount
      document.body.classList.remove("hide-scrollbars");
      document.documentElement.classList.remove("hide-scrollbars");
    };
  }, []);

  useEffect(() => {
    console.log("Posterizarr UI started - UI-Logger active");
    console.info(" UI logs will be saved to FrontendUI.log");

    return () => {
      // uiLogger.destroy();
    };
  }, []);

  // Show loading screen when authenticated without login (auth disabled on startup)
  // This provides a smooth experience even when auth is not required
  useEffect(() => {
    if (
      isAuthenticated &&
      !hasLoggedIn &&
      !loading &&
      isAuthEnabled === false &&
      !hasShownStartupScreen.current
    ) {
      // Auth is disabled, show loading screen until dashboard is fully loaded
      hasShownStartupScreen.current = true;
      setShowLoadingScreen(true);
    }
  }, [isAuthenticated, hasLoggedIn, loading, isAuthEnabled]);

  // Check onboarding status when authenticated
  useEffect(() => {
    if (!isAuthenticated) {
      setOnboardingChecked(false);
      return undefined;
    }

    let cancelled = false;
    fetch("/api/config")
      .then((res) => res.json())
      .then((data) => {
        if (!cancelled && data && data._root && data._root.onboarding_completed === false) {
          setShowOnboarding(true);
        }
      })
      .catch((err) => console.error("Error fetching config for onboarding:", err))
      .finally(() => {
        if (!cancelled) setOnboardingChecked(true);
      });

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated]);

  // Allow reopening the guided onboarding setup wizard from Dashboard
  useEffect(() => {
    const handleOpenOnboarding = () => setShowOnboarding(true);
    window.addEventListener("openOnboarding", handleOpenOnboarding);
    return () => window.removeEventListener("openOnboarding", handleOpenOnboarding);
  }, []);

  // Check once per session if an updated stable release should display the post-update What's New modal
  useEffect(() => {
    if (
      !isAuthenticated ||
      loading ||
      !onboardingChecked ||
      showOnboarding ||
      showLoadingScreen ||
      hasCheckedWhatsNew.current
    ) {
      return undefined;
    }

    let cancelled = false;
    fetch("/api/whats-new")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled) return;
        hasCheckedWhatsNew.current = true;
        if (!data || !data.success || !data.should_show || !data.release) return;

        let localSeen = null;
        try {
          localSeen = localStorage.getItem("posterizarr_last_seen_release");
        } catch {
          localSeen = null;
        }
        if (localSeen && localSeen === data.installed_version) return;

        setWhatsNewData({
          installed_version: data.installed_version,
          release: data.release,
        });
      })
      .catch((err) => console.error("Error checking release notes:", err));

    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, loading, onboardingChecked, showOnboarding, showLoadingScreen]);

  const handleDismissWhatsNew = (navigateToAbout = false) => {
    const versionToDismiss = whatsNewData?.installed_version;
    setWhatsNewData(null);
    if (versionToDismiss) {
      try {
        localStorage.setItem("posterizarr_last_seen_release", versionToDismiss);
      } catch {
        // Ignore storage restrictions
      }
      fetch("/api/whats-new/dismiss", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: versionToDismiss }),
      }).catch((err) => console.error("Error dismissing What's New modal:", err));
    }
    if (navigateToAbout) {
      navigate("/about");
    }
  };

  // Hide loading screen when dashboard is fully loaded (only on dashboard route)
  // OR immediately hide if we're on a non-dashboard route
  useEffect(() => {
    if (showLoadingScreen) {
      // Safety timeout: Never allow the loading screen overlay to hang longer than 4 seconds
      const safetyTimeout = setTimeout(() => {
        setShowLoadingScreen(false);
      }, 4000);

      if (isDashboardRoute && isDashboardFullyLoaded) {
        // Dashboard is ready - hide loading screen
        const timer = setTimeout(() => {
          setShowLoadingScreen(false);
        }, 300);
        return () => {
          clearTimeout(safetyTimeout);
          clearTimeout(timer);
        };
      } else if (!isDashboardRoute) {
        // We're not on dashboard - hide loading screen immediately
        // This fixes the bug where reload on other pages causes loading screen to hang
        setShowLoadingScreen(false);
      }

      return () => clearTimeout(safetyTimeout);
    }
  }, [isDashboardRoute, isDashboardFullyLoaded, showLoadingScreen]);

  // Handle login success with loading screen
  const handleLoginSuccess = (credentials) => {
    setShowLoadingScreen(true);
    setHasLoggedIn(true);
    login(credentials);

    // Loading screen will be hidden when dashboard fully loads
    // No timeout needed - controlled by dashboard loading state
  };

  // Show loading spinner while checking auth status on initial load
  if (loading && !hasLoggedIn) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-theme-dark via-theme-darker to-theme-dark flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="w-16 h-16 animate-spin text-theme-primary mx-auto mb-4" />
          <p className="text-theme-muted">Loading...</p>
        </div>
      </div>
    );
  }

  // Show login screen if auth is required and user is not authenticated
  if (!isAuthenticated) {
    return <LoginScreen onLoginSuccess={handleLoginSuccess} />;
  }

  // Show main app if authenticated (or auth is disabled)
  // When showLoadingScreen is true, render the UI but overlay the loading screen
  return (
    <>
      {/* Onboarding Modal - highest priority */}
      {showOnboarding && <OnboardingModal onComplete={(targetRoute) => {
        setShowOnboarding(false);
        if (typeof targetRoute === "string" && targetRoute.startsWith("/")) {
          navigate(targetRoute);
        } else {
          navigate(targetRoute ? "/dynamic-overlays?setupWizard=1" : "/");
        }
      }} />}

      {/* Post-update Release Notes Modal */}
      {!showOnboarding && !showLoadingScreen && whatsNewData && (
        <WhatsNewModal
          isOpen={true}
          release={whatsNewData.release}
          installedVersion={whatsNewData.installed_version}
          onClose={() => handleDismissWhatsNew(false)}
          onViewAllReleases={() => handleDismissWhatsNew(true)}
        />
      )}

      {/* Loading Screen Overlay - shown over the UI during login transition */}
      {showLoadingScreen && (
        <div className="fixed inset-0 z-[9999] bg-theme-bg">
          <LoadingScreen />
        </div>
      )}

      {/* Main App - rendered in background while loading screen is shown */}
      <div className="app-shell min-h-screen text-theme-text">
        <TopNavbar />
        <GlobalSearchModal />
        <Sidebar />

        <main
          className={`app-content pt-16 transition-all duration-300 ${isCollapsed ? "md:ml-20" : "md:ml-64"
            }`}
        >
          {/* Extra padding on mobile for sidebar menu */}
          <div className="md:pt-0">
            <div className="py-4 sm:py-6 px-3 sm:px-4 lg:px-8">
              <Routes>
                <Route path="/" element={<Dashboard />} />
                <Route path="/run-modes" element={<RunModes />} />
                <Route path="/queue" element={<QueueView />} />
                <Route path="/scheduler" element={<SchedulerSettings />} />
                <Route path="/assets-manager" element={<AssetsManager />} />
                <Route path="/manual-assets" element={<ManualAssets />} />
                <Route path="/mediux" element={<MediuxPage />} />
                <Route path="/tpdb-import" element={<TpdbPage />} />
                <Route path="/asset-title-review" element={<AssetTitleReviewPage />} />
                {/* Route for Backup Assets - pointing to GalleryHub which handles the rendering */}
                <Route path="/asset-backups" element={<GalleryHub />} />
                <Route path="/image-quarantine" element={<ImageQuarantine />} />
                <Route path="/asset-overview" element={<AssetOverview />} />
                <Route path="/runtime-history" element={<RuntimeHistory />} />
                <Route
                  path="/media-server-export"
                  element={<Navigate to="/media-server-export/plex" replace />}
                />
                <Route
                  path="/media-server-export/plex"
                  element={<PlexExport />}
                />
                <Route
                  path="/media-server-export/jellyfin-emby"
                  element={<JellyfinEmbyExport />}
                />
                <Route path="/media-server-logos" element={<LogoBrowser />} />
                <Route path="/media-server-collections" element={<CollectionExplorer />} />

                <Route
                  path="/gallery"
                  element={<Navigate to="/gallery/posters" replace />}
                />
                <Route path="/gallery/posters" element={<GalleryHub />} />
                <Route path="/gallery/backgrounds" element={<GalleryHub />} />
                <Route path="/gallery/seasons" element={<GalleryHub />} />
                <Route path="/gallery/titlecards" element={<GalleryHub />} />

                <Route path="/test-gallery" element={<TestGallery />} />
                <Route path="/blueprints" element={<Blueprints />} />
                <Route path="/dynamic-overlays" element={<DynamicOverlays />} />

                <Route
                  path="/config"
                  element={<Navigate to="/config/system" replace />}
                />
                <Route
                  path="/config/system"
                  element={<ConfigEditor tab="System" />}
                />
                <Route
                  path="/config/providers"
                  element={<ConfigEditor tab="Providers" />}
                />
                <Route
                  path="/config/services"
                  element={<ConfigEditor tab="Media Servers" />}
                />
                <Route
                  path="/config/visuals"
                  element={<ConfigEditor tab="Global Visuals" />}
                />
                <Route
                  path="/config/posters"
                  element={<ConfigEditor tab="Posters" />}
                />
                <Route
                  path="/config/seasons"
                  element={<ConfigEditor tab="Seasons" />}
                />
                <Route
                  path="/config/backgrounds"
                  element={<ConfigEditor tab="Backgrounds" />}
                />
                <Route
                  path="/config/squareart"
                  element={<ConfigEditor tab="Square Art" />}
                />
                <Route
                  path="/config/titlecards"
                  element={<ConfigEditor tab="Title Cards" />}
                />
                <Route
                  path="/config/collections"
                  element={<ConfigEditor tab="Collections" />}
                />

                <Route path="/logs" element={<LogViewer />} />
                <Route path="/how-it-works" element={<HowItWorks />} />
                <Route path="/auto-triggers" element={<AutoTriggers />} />
                <Route path="/about" element={<About />} />
              </Routes>
            </div>
          </div>
        </main>
      </div>
    </>
  );
}

function App() {
  return (
    <Router>
      <ThemeProvider>
        <AuthProvider>
          <SidebarProvider>
            <ToastProvider>
              <DashboardLoadingProvider>
                <AppContent />
              </DashboardLoadingProvider>
            </ToastProvider>
          </SidebarProvider>
        </AuthProvider>
      </ThemeProvider>
    </Router>
  );
}

export default App;