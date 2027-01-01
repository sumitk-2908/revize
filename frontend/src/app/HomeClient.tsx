"use client";

import { useEffect, useState, useMemo } from "react";
import { supabase } from "@/app/lib/api/core";
import { LandingHero } from "@/components/landing/LandingHero";
import SubjectGrid from "@/components/SubjectGrid";
import { Subject, Branch } from "@/app/lib/api/subjects";

interface HomeClientProps {
  initialSubjects: Subject[];
  counts: Record<string, number>;
  branches: Branch[];
}

export default function HomeClient({ initialSubjects, counts, branches }: HomeClientProps) {
  const [authStatus, setAuthStatus] = useState<"loading" | "authenticated" | "unauthenticated">("loading");
  const [userFavs, setUserFavs] = useState<string[]>([]);
  const [userBranchId, setUserBranchId] = useState<number | null>(null);
  const [userYear, setUserYear] = useState<number | null>(null);

  useEffect(() => {
    let isMounted = true;
    const checkAuth = async () => {
      const { data: { session } } = await supabase.auth.getSession();

      if (!session) {
        if (isMounted) setAuthStatus("unauthenticated");
        return;
      }

      if (isMounted) setAuthStatus("authenticated");

      const { data: profile } = await supabase
        .from("profiles")
        .select("favorite_subjects, branch_id, year_of_study")
        .eq("id", session.user.id)
        .single();

      if (isMounted) {
        if (profile?.favorite_subjects) {
          setUserFavs(profile.favorite_subjects);
        }
        setUserBranchId(profile?.branch_id ?? null);
        setUserYear(profile?.year_of_study ?? null);
      }
    };
    checkAuth();

    return () => { isMounted = false; };
  }, []);

  const sortedSubjects = useMemo(() => {
    return [...initialSubjects].sort((a, b) => {
      const aIsFav = userFavs.includes(a.name);
      const bIsFav = userFavs.includes(b.name);

      if (aIsFav && !bIsFav) return -1;
      if (!aIsFav && bIsFav) return 1;

      const aCount = counts[a.name.toUpperCase()] || 0;
      const bCount = counts[b.name.toUpperCase()] || 0;

      if (aCount > 0 && bCount === 0) return -1;
      if (aCount === 0 && bCount > 0) return 1;
      if (aCount !== bCount) return bCount - aCount;

      return a.name.localeCompare(b.name);
    });
  }, [initialSubjects, counts, userFavs]);

  return (
    <>
      {authStatus !== "authenticated" && <LandingHero />}

      <section id="subjects" className={authStatus !== "authenticated" ? "border-t border-border pt-10" : ""}>
        <SubjectGrid
          heading={authStatus === "authenticated" ? "h1" : "h2"}
          subjects={sortedSubjects}
          subjectCounts={counts}
          branches={branches}
          defaultBranchId={userBranchId}
          defaultYear={userYear}
        />
      </section>
    </>
  );
}
