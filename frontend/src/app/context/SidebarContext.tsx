"use client";

import { createContext, useContext, useEffect, useState, useCallback } from "react";
import { usePathname } from "next/navigation";
import { supabase } from "@/app/lib/api/core";
import { searchDocuments } from "@/app/lib/api/documents";
import { dispatchToast as showToast } from "@/app/lib/toast";
import { DocumentWithAnalytics } from "@/app/lib/document-types";

interface SidebarContextType {
  pathname: string;
  isOffline: boolean;
  sidebarCollapsed: boolean;
  setReaderCollapsed: (value: boolean | null) => void;
  showMobileMenu: boolean;
  sidebarLoading: boolean;
  pendingCount: number;
  searchQuery: string;
  searchMode: "keyword" | "hybrid";
  globalSearchResults: DocumentWithAnalytics[];
  isSearching: boolean;

  setSidebarCollapsed: (v: boolean) => void;
  setShowMobileMenu: (v: boolean) => void;
  setSearchQuery: (v: string) => void;
  setSearchMode: (v: "keyword" | "hybrid") => void;
}

const SidebarContext = createContext<SidebarContextType | undefined>(undefined);

export function SidebarProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [isOffline, setIsOffline] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [readerCollapsed, setReaderCollapsed] = useState<boolean | null>(null);
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const [sidebarLoading, setSidebarLoading] = useState(true);
  const [pendingCount, setPendingCount] = useState(0);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchMode, setSearchMode] = useState<"keyword" | "hybrid">("keyword");
  const [globalSearchResults, setGlobalSearchResults] = useState<DocumentWithAnalytics[]>([]);
  const [isSearching, setIsSearching] = useState(false);

  const refreshSidebarData = useCallback(async () => {
    const { count } = await supabase
      .from('documents')
      .select('*', { count: 'exact', head: true })
      .eq('status', 'pending');

    if (count !== null) setPendingCount(count);
  }, []);


  useEffect(() => {
    setIsOffline(!navigator.onLine);
    const handleOnline = () => { setIsOffline(false); showToast("Connection Restored", "You are back online.", "success"); };
    const handleOffline = () => { setIsOffline(true); showToast("Connection Lost", "You are operating offline. You can still access saved bookmarks.", "error"); };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => { window.removeEventListener("online", handleOnline); window.removeEventListener("offline", handleOffline); };
  }, []);

  useEffect(() => {
    const initializeData = async () => {
      await refreshSidebarData();
      setSidebarLoading(false);
    };
    initializeData();
  }, [refreshSidebarData]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }: any) => {
      setSidebarCollapsed(!session);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event: any, session: any) => {
      refreshSidebarData();
      if (event === 'SIGNED_IN') {
        setSidebarCollapsed(false);
      } else if (event === 'SIGNED_OUT') {
        setSidebarCollapsed(true);
        setSearchMode("keyword");
      }
    });
    return () => subscription.unsubscribe();
  }, [refreshSidebarData]);

  useEffect(() => {
    // Coordinate with CommandPalette so semantic/hybrid mode never sends a
    // duplicate keyword request while the user types.
    if (searchMode === "hybrid") {
      setIsSearching(false);
      return;
    }
    if (!searchQuery.trim()) {
      setGlobalSearchResults([]);
      setIsSearching(false);
      return;
    }
    const controller = new AbortController();
    setGlobalSearchResults([]);
    setIsSearching(true);
    const debounceTimer = setTimeout(async () => {
      const response = await searchDocuments({
        query: searchQuery,
        limit: 8,
        signal: controller.signal,
      });
      if (controller.signal.aborted || response.aborted) return;
      setGlobalSearchResults(response.data);
      setIsSearching(false);
    }, 300);
    return () => {
      clearTimeout(debounceTimer);
      controller.abort();
    };
  }, [searchQuery, searchMode]);

  return (
    <SidebarContext.Provider value={{
      pathname, isOffline, sidebarCollapsed: readerCollapsed ?? sidebarCollapsed, showMobileMenu, sidebarLoading, pendingCount, searchQuery, searchMode, globalSearchResults, isSearching,
      setReaderCollapsed, setSidebarCollapsed: readerCollapsed === null ? setSidebarCollapsed : setReaderCollapsed, setShowMobileMenu, setSearchQuery, setSearchMode
    }}>
      {children}
    </SidebarContext.Provider>
  );
}

export function useSidebar() {
  const context = useContext(SidebarContext);
  if (context === undefined) {
    throw new Error("useSidebar must be used within a SidebarProvider");
  }
  return context;
}
