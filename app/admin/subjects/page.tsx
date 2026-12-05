"use client";

import { Fragment, useState, useEffect } from "react";
import { useRouter } from "next/navigation";

interface Subject {
  id: string;
  name: string;
  gradeLevel: string;
  track: string | null;
  createdAt: string;
}

export default function SubjectsPage() {
  const router = useRouter();
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [formData, setFormData] = useState({ name: "", gradeLevel: "", tracks: [] as string[] });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const TRACK_OPTIONS = ["ABM", "HUMSS", "STEM", "GAS"];

  function parseTracks(track: string | null) {
    if (!track) return [];
    if (track.trim().toUpperCase() === "ALL") return ["ALL"];
    return (track || "")
      .split(/[,|]/)
      .map((value) => value.trim().toUpperCase())
      .filter(Boolean);
  }

  function formatTracks(track: string | null) {
    const tracks = parseTracks(track);
    if (tracks.includes("ALL")) return "All Tracks";
    return tracks.length > 0 ? tracks.join(", ") : "All Tracks";
  }

  useEffect(() => {
    fetchSubjects();
  }, []);

  async function fetchSubjects() {
    try {
      const response = await fetch("/api/admin/subjects");
      if (response.ok) {
        setSubjects(await response.json());
      }
    } catch (error) {
      console.error("Failed to fetch subjects:", error);
    } finally {
      setLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    try {
      const method = editingId ? "PUT" : "POST";
      const body = {
        name: formData.name,
        gradeLevel: formData.gradeLevel,
        track: formData.tracks.join(","),
        ...(editingId ? { id: editingId } : {}),
      };

      const response = await fetch("/api/admin/subjects", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (response.ok) {
        setFormData({ name: "", gradeLevel: "", tracks: [] });
        setEditingId(null);
        setShowForm(false);
        await fetchSubjects();
      }
    } catch (error) {
      console.error("Failed to save subject:", error);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("Delete this subject?")) return;
    try {
      const response = await fetch(`/api/admin/subjects?id=${id}`, {
        method: "DELETE",
      });
      if (response.ok) {
        await fetchSubjects();
      }
    } catch (error) {
      console.error("Failed to delete subject:", error);
    }
  }

  function handleEdit(subject: Subject) {
    setFormData({
      name: subject.name,
      gradeLevel: subject.gradeLevel,
      tracks: parseTracks(subject.track),
    });
    setEditingId(subject.id);
    setShowForm(true);
  }

  function toggleTrack(track: string) {
    setFormData((current) => {
      if (track === "ALL") {
        return {
          ...current,
          tracks: current.tracks.includes("ALL") ? [] : ["ALL"],
        };
      }

      const withoutAll = current.tracks.filter((value) => value !== "ALL");
      return {
        ...current,
        tracks: withoutAll.includes(track)
          ? withoutAll.filter((value) => value !== track)
          : [...withoutAll, track],
      };
    });
  }

  const normalizedSearchTerm = searchTerm.trim().toLowerCase();
  const filteredSubjects = subjects.filter((subject) =>
    subject.name.toLowerCase().includes(normalizedSearchTerm)
  );
  const groupedSubjects = ["G11", "G12"].map((gradeLevel) => ({
    gradeLevel,
    subjects: filteredSubjects
      .filter((subject) => subject.gradeLevel === gradeLevel)
      .sort((a, b) => a.name.localeCompare(b.name)),
  }));
  const otherSubjects = filteredSubjects
    .filter((subject) => !["G11", "G12"].includes(subject.gradeLevel))
    .sort((a, b) => a.gradeLevel.localeCompare(b.gradeLevel) || a.name.localeCompare(b.name));

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 to-slate-800 p-8">
      <div className="w-full">
        {/* Header */}
        <div className="mb-8">
          <button
            onClick={() => router.back()}
            className="mb-4 px-3 py-1 bg-slate-700 hover:bg-slate-600 text-slate-300 rounded-lg text-sm"
          >
            ← Back
          </button>
          <h1 className="text-4xl font-bold text-white mb-2">Subjects Management</h1>
          <p className="text-slate-400">Manage all subjects in the system</p>
        </div>

        <div className="mb-6 flex flex-col gap-3 sm:flex-row">
          <input
            type="search"
            aria-label="Search subjects by name"
            placeholder="Search subjects..."
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            className="min-w-0 flex-1 rounded-lg border border-slate-600 bg-slate-800 px-4 py-2 text-white placeholder-slate-400 focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => {
              setShowForm(!showForm);
              if (showForm) {
                setEditingId(null);
                setFormData({ name: "", gradeLevel: "", tracks: [] });
              }
            }}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg"
          >
            {showForm ? "Cancel" : "Add Subject"}
          </button>
        </div>

        {/* Add/Edit Form */}
        {showForm && (
          <div className="bg-slate-800 border border-slate-700 rounded-xl p-6 mb-8">
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-sm text-slate-300 mb-2">Name</label>
                <input
                  type="text"
                  required
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full px-4 py-2 bg-slate-700 border border-slate-600 rounded-lg text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="block text-sm text-slate-300 mb-2">Grade Level</label>
                <select
                  required
                  value={formData.gradeLevel}
                  onChange={(e) => setFormData({ ...formData, gradeLevel: e.target.value })}
                  className="w-full px-4 py-2 bg-slate-700 border border-slate-600 rounded-lg text-white focus:outline-none focus:border-indigo-500"
                >
                  <option value="">Select Grade Level</option>
                  <option value="G11">Grade 11</option>
                  <option value="G12">Grade 12</option>
                </select>
              </div>
              <div>
                <label className="block text-sm text-slate-300 mb-2">Tracks</label>
                <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-600 bg-slate-700 px-3 py-2 text-white">
                    <input
                      type="checkbox"
                      checked={formData.tracks.includes("ALL")}
                      onChange={() => toggleTrack("ALL")}
                      className="h-4 w-4"
                    />
                    All Tracks
                  </label>
                  {TRACK_OPTIONS.map((track) => (
                    <label
                      key={track}
                      className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-600 bg-slate-700 px-3 py-2 text-white"
                    >
                      <input
                        type="checkbox"
                        checked={formData.tracks.includes(track)}
                        onChange={() => toggleTrack(track)}
                        className="h-4 w-4"
                      />
                      {track}
                    </label>
                  ))}
                </div>
              </div>
              <button
                type="submit"
                className="w-full px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-semibold"
              >
                {editingId ? "Update Subject" : "Create Subject"}
              </button>
            </form>
          </div>
        )}

        {/* Subjects Table */}
        <div className="bg-slate-800 border border-slate-700 rounded-xl overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-slate-400">Loading...</div>
          ) : subjects.length === 0 ? (
            <div className="p-8 text-center text-slate-400">No subjects found</div>
          ) : filteredSubjects.length === 0 ? (
            <div className="p-8 text-center text-slate-400">
              No subjects match “{searchTerm.trim()}”.
            </div>
          ) : (
            <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] table-fixed">
              <colgroup>
                <col className="w-[48%]" />
                <col className="w-[16%]" />
                <col className="w-[16%]" />
                <col className="w-[20%]" />
              </colgroup>
              <thead>
                <tr className="border-b border-slate-700 bg-slate-900">
                  <th className="px-6 py-3 text-left text-sm font-semibold text-slate-300">Name</th>
                  <th className="whitespace-nowrap px-4 py-3 text-left text-sm font-semibold text-slate-300">Grade Level</th>
                  <th className="px-6 py-3 text-left text-sm font-semibold text-slate-300">Track</th>
                  <th className="whitespace-nowrap px-3 py-3 text-right text-sm font-semibold text-slate-300">Actions</th>
                </tr>
              </thead>
              <tbody>
                {[...groupedSubjects, ...(otherSubjects.length ? [{ gradeLevel: "Other", subjects: otherSubjects }] : [])].map(
                  ({ gradeLevel, subjects: gradeSubjects }) =>
                    gradeSubjects.length > 0 && (
                      <Fragment key={gradeLevel}>
                        <tr className="border-b border-slate-700 bg-slate-700/70 light:border-slate-300 light:bg-slate-100">
                          <th
                            colSpan={4}
                            className="px-6 py-2 text-left text-sm font-bold text-white light:text-slate-800"
                          >
                            {gradeLevel === "Other" ? "Other Grade Levels" : `Grade ${gradeLevel.slice(1)}`}
                            <span className="ml-2 font-normal text-slate-300 light:text-slate-600">
                              ({gradeSubjects.length} subjects)
                            </span>
                          </th>
                        </tr>
                        {gradeSubjects.map((subject) => (
                          <tr key={subject.id} className="border-b border-slate-700 hover:bg-slate-700/50">
                            <td className="px-6 py-3 text-white">{subject.name}</td>
                            <td className="whitespace-nowrap px-4 py-3 text-slate-400">{subject.gradeLevel}</td>
                            <td className="px-6 py-3 text-slate-400">{formatTracks(subject.track)}</td>
                            <td className="px-3 py-3">
                              <div className="flex items-center justify-end gap-2 whitespace-nowrap">
                                <button
                                  onClick={() => handleEdit(subject)}
                                  className="shrink-0 rounded bg-indigo-600 px-3 py-1 text-sm text-white hover:bg-indigo-700"
                                >
                                  Edit
                                </button>
                                <button
                                  onClick={() => handleDelete(subject.id)}
                                  className="shrink-0 rounded bg-red-600 px-3 py-1 text-sm text-white hover:bg-red-700"
                                >
                                  Delete
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </Fragment>
                    )
                )}
              </tbody>
            </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
