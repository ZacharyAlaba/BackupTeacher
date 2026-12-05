"use client";

import { useCallback, useEffect, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";

interface Section {
  id: string;
  name: string;
  track: string;
}

interface RolloverStudent {
  id: string;
  studentId: string;
  name: string;
  gradeLevel: string;
  section: Section;
}

export default function StudentRolloverPage() {
  const router = useRouter();
  const { data: session, status } = useSession();
  const [students, setStudents] = useState<RolloverStudent[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [selectedPromotionIds, setSelectedPromotionIds] = useState<string[]>([]);
  const [targetSections, setTargetSections] = useState<Record<string, string>>({});
  const [selectedGraduationIds, setSelectedGraduationIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const grade11Students = useMemo(
    () => students.filter((student) => student.gradeLevel === "G11"),
    [students]
  );
  const grade12Students = useMemo(
    () => students.filter((student) => student.gradeLevel === "G12"),
    [students]
  );
  const selectedPromotions = grade11Students.filter((student) =>
    selectedPromotionIds.includes(student.id)
  );
  const missingTargetCount = selectedPromotions.filter(
    (student) => !targetSections[student.id]
  ).length;

  const loadRolloverData = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/admin/students/rollover", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Failed to load students for rollover");
      }

      const nextStudents: RolloverStudent[] = result.students;
      const nextSections: Section[] = result.sections;
      const nextGrade11 = nextStudents.filter((student) => student.gradeLevel === "G11");
      const nextGrade12 = nextStudents.filter((student) => student.gradeLevel === "G12");
      const nextTargets: Record<string, string> = {};

      for (const student of nextGrade11) {
        const sameTrackSections = nextSections.filter(
          (section) => section.track === student.section.track
        );
        if (sameTrackSections.length === 1) {
          nextTargets[student.id] = sameTrackSections[0].id;
        }
      }

      setStudents(nextStudents);
      setSections(nextSections);
      setSelectedPromotionIds(nextGrade11.map((student) => student.id));
      setTargetSections(nextTargets);
      setSelectedGraduationIds(nextGrade12.map((student) => student.id));
      setError("");
    } catch (loadError) {
      console.error("Failed to load student rollover data:", loadError);
      setError(loadError instanceof Error ? loadError.message : "Failed to load student rollover data");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (status === "unauthenticated") {
      router.replace("/login");
      return;
    }

    if (status === "authenticated" && session?.user?.role !== "ADMIN") {
      router.replace("/");
      return;
    }

    if (status === "authenticated" && session?.user?.role === "ADMIN") {
      void loadRolloverData();
    }
  }, [status, session, router, loadRolloverData]);

  function toggleSelected(id: string, setSelectedIds: Dispatch<SetStateAction<string[]>>) {
    setSelectedIds((selectedIds) =>
      selectedIds.includes(id)
        ? selectedIds.filter((selectedId) => selectedId !== id)
        : [...selectedIds, id]
    );
  }

  async function handleSubmit() {
    const promotions = selectedPromotions.map((student) => ({
      studentId: student.id,
      targetSectionId: targetSections[student.id],
    }));

    if (promotions.length === 0 && selectedGraduationIds.length === 0) {
      setError("Select students to promote or graduate.");
      return;
    }
    if (missingTargetCount > 0) {
      setError("Choose a Grade 12 section for each selected Grade 11 student.");
      return;
    }

    const summary = [
      promotions.length > 0 ? `${promotions.length} Grade 11 student(s) promoted` : "",
      selectedGraduationIds.length > 0 ? `${selectedGraduationIds.length} Grade 12 student(s) marked graduated` : "",
    ].filter(Boolean).join(" and ");

    if (
      !window.confirm(
        `Confirm year-end rollover?\n\n${summary}.\n\nCurrent subject enrollments will be cleared. Student accounts, grades, and attendance history will be kept. This change cannot be automatically undone.`
      )
    ) {
      return;
    }

    setSaving(true);
    setError("");
    setSuccess("");

    try {
      const response = await fetch("/api/admin/students/rollover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          promotions,
          graduationIds: selectedGraduationIds,
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Failed to process year-end rollover");
      }

      setSuccess(
        `Rollover complete: ${result.promoted} student(s) promoted and ${result.graduated} student(s) marked graduated.`
      );
      await loadRolloverData();
    } catch (submitError) {
      console.error("Failed to process student rollover:", submitError);
      setError(submitError instanceof Error ? submitError.message : "Failed to process year-end rollover");
    } finally {
      setSaving(false);
    }
  }

  if (status === "loading" || loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center text-white">
        Loading rollover data...
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 to-slate-800 p-6">
      <div className="mx-auto w-full max-w-6xl">
        <button
          type="button"
          onClick={() => router.push("/admin/students")}
          className="mb-4 rounded-lg bg-slate-700 px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-600"
        >
          ← Back to Students
        </button>
        <h1 className="mb-2 text-3xl font-bold text-white">Year-End Student Rollover</h1>
        <p className="mb-6 text-slate-300">
          Review Grade 11 promotions and Grade 12 graduations before confirming. Student accounts,
          grades, and attendance history are preserved. Current subject enrollments are cleared so
          teachers can enroll students for the new year.
        </p>

        {error && (
          <div className="mb-5 rounded-lg border border-red-500/50 bg-red-500/10 p-4 text-red-200">
            {error}
          </div>
        )}
        {success && (
          <div className="mb-5 rounded-lg border border-emerald-500/50 bg-emerald-500/10 p-4 text-emerald-200">
            {success}
          </div>
        )}

        <section className="mb-6 rounded-xl border border-slate-700 bg-slate-800 p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold text-white">Promote Grade 11 to Grade 12</h2>
              <p className="mt-1 text-sm text-slate-400">
                Choose which students to promote and assign each to a Grade 12 section.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                setSelectedPromotionIds(
                  selectedPromotionIds.length === grade11Students.length
                    ? []
                    : grade11Students.map((student) => student.id)
                )
              }
              className="rounded-lg border border-slate-600 px-3 py-2 text-sm text-slate-200 hover:bg-slate-700"
              disabled={grade11Students.length === 0}
            >
              {selectedPromotionIds.length === grade11Students.length ? "Select None" : "Select All"}
            </button>
          </div>

          {grade11Students.length === 0 ? (
            <p className="rounded-lg bg-slate-900/50 p-4 text-slate-400">No active Grade 11 students to promote.</p>
          ) : (
            <>
            {sections.length === 0 && (
              <p className="mb-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
                Create Grade 12 sections before promoting students.
              </p>
            )}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-left text-sm">
                <thead className="border-b border-slate-600 text-slate-300">
                  <tr>
                    <th className="px-3 py-3">Select</th>
                    <th className="px-3 py-3">Student</th>
                    <th className="px-3 py-3">Current Section</th>
                    <th className="px-3 py-3">Grade 12 Section</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-700">
                  {grade11Students.map((student) => (
                    <tr key={student.id}>
                      <td className="px-3 py-3">
                        <input
                          type="checkbox"
                          checked={selectedPromotionIds.includes(student.id)}
                          onChange={() =>
                            toggleSelected(student.id, setSelectedPromotionIds)
                          }
                          aria-label={`Select ${student.name} for promotion`}
                        />
                      </td>
                      <td className="px-3 py-3 text-white">
                        <div>{student.name}</div>
                        <div className="text-xs text-slate-400">{student.studentId}</div>
                      </td>
                      <td className="px-3 py-3 text-slate-300">
                        {student.section.name} <span className="text-slate-500">({student.section.track})</span>
                      </td>
                      <td className="px-3 py-3">
                        <select
                          value={targetSections[student.id] || ""}
                          onChange={(event) =>
                            setTargetSections({
                              ...targetSections,
                              [student.id]: event.target.value,
                            })
                          }
                          disabled={!selectedPromotionIds.includes(student.id) || sections.length === 0}
                          className="w-full rounded-lg border border-slate-600 bg-slate-700 px-3 py-2 text-white disabled:opacity-50"
                          aria-label={`Grade 12 section for ${student.name}`}
                        >
                          <option value="">Choose a Grade 12 section</option>
                          {sections.map((section) => (
                            <option key={section.id} value={section.id}>
                              {section.name} ({section.track})
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </section>

        <section className="mb-6 rounded-xl border border-slate-700 bg-slate-800 p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold text-white">Mark Grade 12 Students as Graduated</h2>
              <p className="mt-1 text-sm text-slate-400">
                Graduated students remain in records but are removed from active class rosters.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                setSelectedGraduationIds(
                  selectedGraduationIds.length === grade12Students.length
                    ? []
                    : grade12Students.map((student) => student.id)
                )
              }
              className="rounded-lg border border-slate-600 px-3 py-2 text-sm text-slate-200 hover:bg-slate-700"
              disabled={grade12Students.length === 0}
            >
              {selectedGraduationIds.length === grade12Students.length ? "Select None" : "Select All"}
            </button>
          </div>

          {grade12Students.length === 0 ? (
            <p className="rounded-lg bg-slate-900/50 p-4 text-slate-400">No active Grade 12 students to graduate.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[600px] text-left text-sm">
                <thead className="border-b border-slate-600 text-slate-300">
                  <tr>
                    <th className="px-3 py-3">Select</th>
                    <th className="px-3 py-3">Student</th>
                    <th className="px-3 py-3">Current Section</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-700">
                  {grade12Students.map((student) => (
                    <tr key={student.id}>
                      <td className="px-3 py-3">
                        <input
                          type="checkbox"
                          checked={selectedGraduationIds.includes(student.id)}
                          onChange={() =>
                            toggleSelected(student.id, setSelectedGraduationIds)
                          }
                          aria-label={`Select ${student.name} for graduation`}
                        />
                      </td>
                      <td className="px-3 py-3 text-white">
                        <div>{student.name}</div>
                        <div className="text-xs text-slate-400">{student.studentId}</div>
                      </td>
                      <td className="px-3 py-3 text-slate-300">
                        {student.section.name} <span className="text-slate-500">({student.section.track})</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <div className="sticky bottom-4 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-600 bg-slate-900/95 p-4 shadow-xl backdrop-blur">
          <div className="text-sm text-slate-300">
            <span className="mr-4">Promoting: {selectedPromotionIds.length}</span>
            <span>Graduating: {selectedGraduationIds.length}</span>
            {missingTargetCount > 0 && (
              <span className="ml-4 text-amber-300">{missingTargetCount} destination(s) needed</span>
            )}
          </div>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={
              saving ||
              (selectedPromotionIds.length === 0 && selectedGraduationIds.length === 0) ||
              missingTargetCount > 0
            }
            className="rounded-lg bg-indigo-600 px-5 py-2.5 font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? "Processing..." : "Review and Confirm Rollover"}
          </button>
        </div>
      </div>
    </div>
  );
}
