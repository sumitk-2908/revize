import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "@/app/context/AuthContext";
import AiStudyTools from "@/components/subject/AiStudyTools";
import { supabase } from "@/app/lib/api/core";

// Exercise the actual study panel, auth subscriptions and fetch client offline.
let session = null;
const listeners = new Set();
function changeAccount(id) {
  session = id ? { user: { id, email_confirmed_at: "2026-01-01", user_metadata: {} }, access_token: id } : null;
  listeners.forEach((notify) => notify("INITIAL_SESSION", session));
}
supabase.auth.getSession = async () => ({ data: { session }, error: null });
supabase.auth.mfa.getAuthenticatorAssuranceLevel = async () => ({ data: { currentLevel: "aal1" } });
supabase.auth.onAuthStateChange = (notify) => {
  listeners.add(notify);
  notify("INITIAL_SESSION", session);
  return { data: { subscription: { unsubscribe: () => listeners.delete(notify) } } };
};

export function getServerSideProps({ query }) {
  return { props: { summary: query.summary ? { text: "Published overview", keyPoints: [] } : null } };
}

export default function Fixture({ summary }) {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <AuthProvider>
        <button onClick={() => changeAccount("alice")}>Alice</button>
        <button onClick={() => changeAccount("bob")}>Bob</button>
        <button onClick={() => changeAccount(null)}>Sign out</button>
        <AiStudyTools documentId={7} summary={summary} />
      </AuthProvider>
    </QueryClientProvider>
  );
}
