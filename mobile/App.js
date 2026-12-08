import React, { useState, useEffect } from 'react';
import { StyleSheet, View, Image, Platform, StatusBar, useWindowDimensions, ActivityIndicator } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import MainScreen from './src/screens/MainScreen';
import LoginScreen from './src/screens/LoginScreen';
import { COLORS } from './src/theme/colors';
import { api } from './src/services/api';
import { saveAuthSession, getAuthSessionAsync, clearAuthSession } from './src/utils/sessionStorage';

export default function App() {
  const isWeb = Platform.OS === 'web';
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();

  // Authentication State
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);

  // Restore persisted cookie/AsyncStorage session on initial mount
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const session = await getAuthSessionAsync();
        if (mounted && session && session.user && session.token) {
          setCurrentUser(session.user);
          setIsAuthenticated(true);
          api.setUser(session.user);
          api.setToken(session.token);

          // Refresh profile silently in background; log out only if token was explicitly rejected (401)
          api.getMe().then((meRes) => {
            if (!mounted) return;
            if (meRes?.success && meRes.user) {
              setCurrentUser(meRes.user);
              saveAuthSession(meRes.user, session.token, 30);
            } else if (meRes?.status === 401) {
              clearAuthSession();
              setIsAuthenticated(false);
              setCurrentUser(null);
              api.setUser(null);
              api.setToken(null);
            }
          }).catch(() => {});
        }
      } finally {
        if (mounted) setIsCheckingAuth(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const handleLoginSuccess = (user, token) => {
    setCurrentUser(user);
    setIsAuthenticated(true);
    api.setUser(user);
    api.setToken(token);
    saveAuthSession(user, token, 30); // Persist for 30 days in cookie & AsyncStorage
  };

  const handleLogout = () => {
    clearAuthSession();
    setIsAuthenticated(false);
    setCurrentUser(null);
    api.setUser(null);
    api.setToken(null);
  };

  // Render Screen Content (Splash / LoginScreen / MainScreen)
  const renderContent = () => {
    if (isCheckingAuth) {
      return (
        <View style={styles.launchScreen}>
          <Image
            source={require('./assets/oll_panel_app_logo.png')}
            style={styles.launchLogo}
            resizeMode="contain"
            accessibilityLabel="OLL Panel"
          />
          <ActivityIndicator size="large" color="#FFFFFF" />
        </View>
      );
    }
    if (!isAuthenticated) {
      return <LoginScreen onLoginSuccess={handleLoginSuccess} />;
    }
    return <MainScreen user={currentUser} onLogout={handleLogout} />;
  };

  if (isWeb) {
    const isMobileViewport = windowWidth <= 480;
    const frameHeight = isMobileViewport ? windowHeight : Math.min(windowHeight - 24, 900);

    return (
      <SafeAreaProvider>
        <StatusBar barStyle="light-content" backgroundColor={COLORS.headerBg} />
        <View
          style={[
            styles.webContainer,
            isMobileViewport && [styles.webContainerMobile, { height: windowHeight, minHeight: windowHeight }],
          ]}
        >
          <View
            style={[
              styles.mobileFrame,
              isMobileViewport
                ? [styles.mobileFrameFullscreen, { height: windowHeight }]
                : { height: frameHeight },
            ]}
          >
            {renderContent()}
          </View>
        </View>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar barStyle="light-content" backgroundColor={COLORS.headerBg} />
      <View style={styles.nativeContainer}>
        {renderContent()}
      </View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  webContainer: {
    flex: 1,
    backgroundColor: '#0B1320',
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    height: '100%',
    minHeight: '100vh',
    paddingVertical: 12,
  },
  webContainerMobile: {
    paddingVertical: 0,
    backgroundColor: COLORS.bgMain,
    overflow: 'hidden',
  },
  mobileFrame: {
    width: '100%',
    maxWidth: 430,
    backgroundColor: COLORS.bgMain,
    borderRadius: 36,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.4,
    shadowRadius: 28,
    elevation: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    flexDirection: 'column',
  },
  mobileFrameFullscreen: {
    maxWidth: '100%',
    height: '100%',
    borderRadius: 0,
    borderWidth: 0,
  },
  nativeContainer: {
    flex: 1,
    backgroundColor: COLORS.headerBg,
  },
  launchScreen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.headerBg,
  },
  launchLogo: {
    width: 220,
    height: 220,
    marginBottom: 24,
  },
});
