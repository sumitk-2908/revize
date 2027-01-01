import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider, useAuth } from "@/app/context/AuthContext";
import { SidebarProvider } from "@/app/context/SidebarContext";
import { CommandPalette } from "@/components/layout/CommandPalette";
import { AuthModal } from "@/components/layout/modals/AuthModal";
import AiStudyTools from "@/components/subject/AiStudyTools";
import AiContentPanel from "@/components/subject/AiContentPanel";
import { supabase } from "@/app/lib/api/core";

// Exercise the actual study panel, auth subscriptions and fetch client offline.
let session = null;
const listeners = new Set();
function changeAccount(id) {
  session = id ? { user: { id, email_confirmed_at: "2026-01-01", user_metadata: {} }, access_token: id } : null;
  listeners.forEach((notify) => notify("INITIAL_SESSION", session));
}
supabase.auth.getSession = async () => ({ data: { session }, error: null });
supabase.auth.mfa.getAuthenticatorAssuranceLevel = async () => ({
  data: { currentLevel: session?.access_token === "admin-aal2" ? "aal2" : "aal1" },
});
supabase.auth.onAuthStateChange = (notify) => {
  listeners.add(notify);
  notify("INITIAL_SESSION", session);
  return { data: { subscription: { unsubscribe: () => listeners.delete(notify) } } };
};

export function getServerSideProps({ query }) {
  return {
    props: {
      documentTitle: query.title || null,
      drawer: query.drawer === "1",
      search: query.search === "1",
      triage: query.triage === "1",
    },
  };
}

function SearchFixture() {
  const [open, setOpen] = useState(false);
  const { isStudent } = useAuth();

  useEffect(() => {
    // Simulate an account change from another tab while the modal is open.
    const switchAccount = () => changeAccount("bob");
    window.addEventListener("fixture-switch-account", switchAccount);
    return () => window.removeEventListener("fixture-switch-account", switchAccount);
  }, []);

  return (
    <SidebarProvider>
      <p>{isStudent ? "Student session ready" : "Guest session"}</p>
      <button onClick={() => setOpen(true)}>Search</button>
      <CommandPalette open={open} onOpenChange={setOpen} isMac={false} />
      <AuthModal />
    </SidebarProvider>
  );
}

export default function Fixture({ documentTitle, search, triage, drawer }) {
  const [client] = useState(() => new QueryClient());
  const studyTools = <AiStudyTools documentId={7} documentTitle={documentTitle} />;
  return (
    <QueryClientProvider client={client}>
      <AuthProvider>
        <button onClick={() => changeAccount("alice")}>Alice</button>
        <button onClick={() => changeAccount("bob")}>Bob</button>
        <button onClick={() => changeAccount(null)}>Sign out</button>
        {triage ? (
          <>
            <button onClick={() => changeAccount("admin-aal2")}>Verify admin MFA</button>
            <AiContentPanel documentId={7} title="Statistics notes" />
          </>
        ) : search ? <SearchFixture /> : drawer ? (
          <Dialog.Root>
            <Dialog.Trigger>Open drawer</Dialog.Trigger>
            <Dialog.Portal>
              <Dialog.Content aria-describedby={undefined}>
                <Dialog.Title>Study AI</Dialog.Title>
                {studyTools}
              </Dialog.Content>
            </Dialog.Portal>
          </Dialog.Root>
        ) : studyTools}
      </AuthProvider>
    </QueryClientProvider>
  );
}
