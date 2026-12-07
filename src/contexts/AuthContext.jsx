import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { authApi } from "../services/authApi.js";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [sessionStatus, setSessionStatus] = useState("checking");
  const sessionCheck = useRef(null);

  const clearSession = useCallback(() => {
    sessionCheck.current?.abort();
    setUser(null);
    setSessionStatus("signed-out");
  }, []);

  const markSignedIn = useCallback((nextUser) => {
    sessionCheck.current?.abort();
    setUser(nextUser || null);
    setSessionStatus(nextUser ? "signed-in" : "signed-out");
  }, []);

  const refreshSession = useCallback(async () => {
    sessionCheck.current?.abort();
    const controller = new AbortController();
    sessionCheck.current = controller;
    const { signal } = controller;
    setSessionStatus("checking");

    try {
      const session = await authApi.getCurrentUser({ signal });
      if (signal.aborted) return null;

      const currentUser = session?.user;
      if (currentUser) {
        markSignedIn(currentUser);
        return currentUser;
      }
    } catch (error) {
      if (signal.aborted) return null;
      if (error.status === 401 || error.status === 403) {
        clearSession();
        return null;
      }
    } finally {
      if (sessionCheck.current === controller) sessionCheck.current = null;
    }

    setSessionStatus("unavailable");
    return null;
  }, [clearSession, markSignedIn]);

  const signOut = useCallback(async () => {
    clearSession();
    await authApi.logout();
  }, [clearSession]);

  useEffect(() => {
    void refreshSession();
    return () => sessionCheck.current?.abort();
  }, [refreshSession]);

  const value = useMemo(
    () => ({
      clearSession,
      markSignedIn,
      refreshSession,
      sessionStatus,
      signOut,
      user
    }),
    [clearSession, markSignedIn, refreshSession, sessionStatus, signOut, user]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error("useAuth must be used inside AuthProvider");
  }

  return context;
}
