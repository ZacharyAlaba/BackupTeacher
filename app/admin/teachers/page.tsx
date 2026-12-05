"use client";

import { useState, useEffect, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { signOut, useSession } from "next-auth/react";

interface Teacher {
  id: string;
  teacherId: string;
  governmentEmail?: string | null;
  user: { name: string; email: string };
  createdAt: string;
}

interface TeacherSignupRequest {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

function generateTemporaryPasswordCode() {
  const randomValues = new Uint32Array(1);
  window.crypto.getRandomValues(randomValues);
  return String(1000 + (randomValues[0] % 9000));
}

export default function TeachersPage() {
  const router = useRouter();
  const { data: session, status } = useSession();
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [signupRequests, setSignupRequests] = useState<TeacherSignupRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [signupRequestsLoading, setSignupRequestsLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [formData, setFormData] = useState({ 
    firstName: "",
    lastName: "",
    email: "",
    governmentEmail: "",
    password: "",
    dateOfBirth: "",
    gender: "",
    phone: "",
    address: ""
  });
  const [temporaryPasswordCode, setTemporaryPasswordCode] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [signupLinkCopied, setSignupLinkCopied] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [signupRequestError, setSignupRequestError] = useState<string | null>(null);
  const [signupRequestActionId, setSignupRequestActionId] = useState<string | null>(null);
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [bulkImportFile, setBulkImportFile] = useState<File | null>(null);
  const [bulkImporting, setBulkImporting] = useState(false);
  const [bulkImportResult, setBulkImportResult] = useState<any>(null);
  const [signupUrl, setSignupUrl] = useState("/signup");
  const firstNameForPassword = formData.firstName.trim().split(/\s+/)[0] || "";
  const generatedTemporaryPassword = firstNameForPassword
    ? `${firstNameForPassword.toLowerCase()}${temporaryPasswordCode}`
    : "";

  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/login");
      return;
    }

    if (status === "authenticated") {
      if (typeof window !== "undefined") {
        setSignupUrl(`${window.location.origin}/signup`);
      }
      fetchTeachers();
      fetchSignupRequests();
    }
  }, [status, router]);

  async function fetchTeachers() {
    setLoading(true);
    try {
      const response = await fetch("/api/admin/teachers");
      if (response.ok) {
        setTeachers(await response.json());
        setErrorMessage(null);
      } else {
        const errorBody = await response.json().catch(() => ({}));
        setErrorMessage(errorBody.error || "Failed to fetch teachers.");
      }
    } catch (error) {
      console.error("Failed to fetch teachers:", error);
      setErrorMessage("Failed to fetch teachers. Check console for details.");
    } finally {
      setLoading(false);
    }
  }

  async function fetchSignupRequests() {
    setSignupRequestsLoading(true);
    try {
      const response = await fetch("/api/admin/teachers/requests");
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error || "Failed to fetch teacher signup requests.");
      }
      setSignupRequests(result);
      setSignupRequestError(null);
    } catch (error) {
      console.error("Failed to fetch teacher signup requests:", error);
      setSignupRequestError(
        error instanceof Error ? error.message : "Failed to fetch teacher signup requests."
      );
    } finally {
      setSignupRequestsLoading(false);
    }
  }

  async function handleSignupRequestAction(id: string, action: "approve" | "reject") {
    if (action === "reject" && !confirm("Reject this signup request? The teacher may submit a new request later.")) {
      return;
    }

    setSignupRequestActionId(id);
    setSignupRequestError(null);
    try {
      const response = await fetch("/api/admin/teachers/requests", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, action }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error || `Failed to ${action} teacher signup request.`);
      }

      setSuccessMessage(
        action === "approve"
          ? "Teacher approved. They can now sign in with their signup password."
          : "Signup request rejected. The teacher may submit a new request."
      );
      await Promise.all([fetchTeachers(), fetchSignupRequests()]);
      window.setTimeout(() => setSuccessMessage(null), 8000);
    } catch (error) {
      console.error(`Failed to ${action} teacher signup request:`, error);
      setSignupRequestError(
        error instanceof Error ? error.message : `Failed to ${action} teacher signup request.`
      );
    } finally {
      setSignupRequestActionId(null);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    try {
      const method = editingId ? "PUT" : "POST";
      const body = {
        ...formData,
        password: editingId ? formData.password : generatedTemporaryPassword,
        name: `${formData.firstName} ${formData.lastName}`.trim(),
        ...(editingId ? { id: editingId } : {}),
      };
      const response = await fetch("/api/admin/teachers", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (response.ok) {
        const result = await response.json();
        setFormData({ firstName: "", lastName: "", email: "", governmentEmail: "", password: "", dateOfBirth: "", gender: "", phone: "", address: "" });
        setTemporaryPasswordCode("");
        setEditingId(null);
        setShowForm(false);
        setSuccessMessage(
          editingId
            ? "Teacher updated successfully."
            : result.emailSent
              ? `Teacher created. Temporary password emailed to ${formData.email}.`
              : `Teacher created, but email delivery failed. Send this temporary password manually: ${generatedTemporaryPassword}`
        );
        await fetchTeachers();
        window.setTimeout(() => setSuccessMessage(null), 8000);
      } else {
        const error = await response.json();
        alert(`Error: ${error.error || error.message || "Unable to save teacher."}`);
      }
    } catch (error) {
      console.error("Failed to save teacher:", error);
      alert("Failed to save teacher");
    }
  }

  function copySignupLink() {
    navigator.clipboard.writeText(signupUrl);
    setSignupLinkCopied(true);
    setTimeout(() => setSignupLinkCopied(false), 2000);
  }

  async function handleDelete(id: string) {
    if (!confirm("Delete this teacher?")) return;
    try {
      const response = await fetch(`/api/admin/teachers?id=${id}`, {
        method: "DELETE",
      });
      if (response.ok) {
        await fetchTeachers();
      }
    } catch (error) {
      console.error("Failed to delete teacher:", error);
    }
  }

  async function handleBulkImport(e: FormEvent) {
    e.preventDefault();

    if (!bulkImportFile) {
      alert("Please select a CSV file");
      return;
    }

    setBulkImporting(true);
    setBulkImportResult(null);

    try {
      const formData = new FormData();
      formData.append("file", bulkImportFile);

      const response = await fetch("/api/admin/teachers/bulk-import", {
        method: "POST",
        body: formData,
      });

      const result = await response.json();
      if (response.ok) {
        setBulkImportResult(result);
        setBulkImportFile(null);
        setShowBulkImport(result.failed > 0);

        if (result.created?.length > 0) {
          const emailedCount = result.created.filter((teacher: any) => teacher.emailSent).length;
          const emailFailures = result.created.filter((teacher: any) => !teacher.emailSent && teacher.temporaryPassword);
          const linkedExistingCount = result.created.filter((teacher: any) => !teacher.emailSent && !teacher.temporaryPassword).length;
          const notices: string[] = [];

          if (emailedCount > 0) {
            notices.push(`Temporary passwords emailed to ${emailedCount} teacher(s).`);
          }
          if (emailFailures.length > 0) {
            const passwordSummary = emailFailures
              .map((teacher: any) => `${teacher.name} (${teacher.email}): ${teacher.temporaryPassword}`)
              .join("\n");
            notices.push(`Some emails failed. Share these temporary passwords manually:\n${passwordSummary}`);
          }
          if (linkedExistingCount > 0) {
            notices.push(`${linkedExistingCount} existing teacher account(s) were linked; their passwords were not changed or emailed.`);
          }

          if (notices.length > 0) alert(notices.join("\n\n"));
        }

        await fetchTeachers();
      } else {
        alert(`Error: ${result.error || "Failed to import teachers."}`);
      }
    } catch (error) {
      console.error("Failed to import teachers:", error);
      alert("Failed to import teachers");
    } finally {
      setBulkImporting(false);
    }
  }

  function handleEdit(teacher: Teacher) {
    const nameParts = teacher.user.name.trim().split(/\s+/);
    setFormData({
      firstName: nameParts.shift() || "",
      lastName: nameParts.join(" "),
      email: teacher.user.email,
      governmentEmail: teacher.governmentEmail || "",
      password: "",
      dateOfBirth: "",
      gender: "",
      phone: "",
      address: "",
    });
    setEditingId(teacher.id);
    setShowForm(true);
  }

  const filteredTeachers = teachers.filter((teacher) =>
    teacher.user.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    teacher.user.email.toLowerCase().includes(searchTerm.toLowerCase())
  );

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 to-slate-800 p-8">
      <div className="w-full">
        {/* Header */}
        <div className="flex justify-between items-center mb-8">
          <div>
            <button
              onClick={() => router.back()}
              className="mb-4 px-3 py-1 bg-slate-700 hover:bg-slate-600 text-slate-300 rounded-lg text-sm"
            >
              ← Back
            </button>
            <h1 className="text-4xl font-bold text-white mb-2">Teachers Management</h1>
            <p className="text-slate-400">View and manage all registered teachers</p>
          </div>
        </div>

        {/* Info Banner - Teacher Self-Registration */}
        <div className="mb-6 rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-6">
          <div className="flex items-start gap-4">
            <div className="flex-shrink-0 text-3xl">👥</div>
            <div className="flex-1">
              <h3 id="teacher-add-instructions-title" className="mb-2 text-lg font-bold text-white light:text-slate-900">How to Add Teachers</h3>
              <p className="text-slate-300 mb-4">
                Teachers can request an account through the signup page. They can sign in after an administrator approves the request. You can also add teachers directly from this panel.
              </p>
              <div className="flex flex-col sm:flex-row gap-3 items-start">
                <div className="flex-1 bg-slate-900/50 rounded-lg px-4 py-3 border border-slate-700 font-mono text-sm text-slate-300 break-all">
                  {signupUrl}
                </div>
                <button
                  onClick={copySignupLink}
                  className="px-4 py-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-semibold whitespace-nowrap transition"
                >
                  {signupLinkCopied ? "✓ Copied!" : "Copy Link"}
                </button>
              </div>
              <p className="text-xs text-slate-500 mt-3">
                Share this link with teachers so they can request an account for admin approval.
              </p>
            </div>
          </div>
        </div>

        {/* Add / Edit Teacher Form */}
        {showForm && (
          <div className="bg-slate-800 border border-slate-700 rounded-xl p-6 mb-8">
            <h3 className="text-lg font-bold text-white mb-4">
              {editingId ? "Edit Teacher" : "Add Teacher"}
            </h3>
            {successMessage && (
              <div className="mb-4 rounded-lg border border-emerald-500 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
                {successMessage}
              </div>
            )}
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-sm text-slate-300 mb-2">First Name</label>
                <input
                  type="text"
                  required
                  value={formData.firstName}
                  onChange={(e) => setFormData({ ...formData, firstName: e.target.value })}
                  className="w-full px-4 py-2 bg-slate-700 border border-slate-600 rounded-lg text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="block text-sm text-slate-300 mb-2">Last Name</label>
                <input
                  type="text"
                  required
                  value={formData.lastName}
                  onChange={(e) => setFormData({ ...formData, lastName: e.target.value })}
                  className="w-full px-4 py-2 bg-slate-700 border border-slate-600 rounded-lg text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="block text-sm text-slate-300 mb-2">Email</label>
                <input
                  type="email"
                  required
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  className="w-full px-4 py-2 bg-slate-700 border border-slate-600 rounded-lg text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="block text-sm text-slate-300 mb-2">Government Email (Optional)</label>
                <input
                  type="email"
                  value={formData.governmentEmail}
                  onChange={(e) => setFormData({ ...formData, governmentEmail: e.target.value })}
                  placeholder="Optional government account email"
                  className="w-full px-4 py-2 bg-slate-700 border border-slate-600 rounded-lg text-white focus:outline-none focus:border-indigo-500"
                />
                <p className="mt-1 text-xs text-slate-400">This is only for reference and will not send an OTP.</p>
              </div>
              {!editingId && (
                <div>
                  <label className="block text-sm text-slate-300 mb-2">Temporary Password</label>
                  <input
                    type="text"
                    readOnly
                    value={generatedTemporaryPassword}
                    placeholder="Enter a first name to generate"
                    className="w-full px-4 py-2 bg-slate-700 border border-slate-600 rounded-lg text-white focus:outline-none"
                  />
                  <p className="mt-1 text-xs text-slate-400">First name followed by a unique 4-digit code.</p>
                </div>
              )}
              <div>
                <label className="block text-sm text-slate-300 mb-2">Date of Birth</label>
                <input
                  type="date"
                  value={formData.dateOfBirth}
                  onChange={(e) => setFormData({ ...formData, dateOfBirth: e.target.value })}
                  className="w-full px-4 py-2 bg-slate-700 border border-slate-600 rounded-lg text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="block text-sm text-slate-300 mb-2">Gender</label>
                <select
                  value={formData.gender}
                  onChange={(e) => setFormData({ ...formData, gender: e.target.value })}
                  className="w-full px-4 py-2 bg-slate-700 border border-slate-600 rounded-lg text-white focus:outline-none focus:border-indigo-500"
                >
                  <option value="">Select Gender</option>
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div>
                <label className="block text-sm text-slate-300 mb-2">Phone</label>
                <input
                  type="tel"
                  value={formData.phone}
                  onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                  className="w-full px-4 py-2 bg-slate-700 border border-slate-600 rounded-lg text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="block text-sm text-slate-300 mb-2">Address</label>
                <input
                  type="text"
                  value={formData.address}
                  onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                  className="w-full px-4 py-2 bg-slate-700 border border-slate-600 rounded-lg text-white focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div className="flex gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowForm(false);
                    setEditingId(null);
                    setFormData({ firstName: "", lastName: "", email: "", governmentEmail: "", password: "", dateOfBirth: "", gender: "", phone: "", address: "" });
                    setSuccessMessage(null);
                  }}
                  className="flex-1 px-4 py-2 bg-slate-700 hover:bg-slate-600 text-white rounded-lg font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg font-semibold"
                >
                  {editingId ? "Update Teacher" : "Create Teacher"}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Search and Add Teacher Controls */}
        <div className="flex flex-col gap-4 mb-6 sm:flex-row sm:items-center sm:justify-between">
          <input
            type="text"
            placeholder="Search by name or email..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full sm:w-2/3 px-4 py-2 bg-slate-700 border border-slate-600 rounded-lg text-white placeholder-slate-400 focus:outline-none focus:border-blue-500"
          />
          <div className="flex gap-3">
            <button
              type="button"
              onClick={() => {
                setFormData({ firstName: "", lastName: "", email: "", governmentEmail: "", password: "", dateOfBirth: "", gender: "", phone: "", address: "" });
                setTemporaryPasswordCode(generateTemporaryPasswordCode());
                setEditingId(null);
                setSuccessMessage(null);
                setShowForm(true);
              }}
              className="px-5 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-semibold"
            >
              Add Teacher
            </button>
            <button
              type="button"
              onClick={() => {
                setShowBulkImport((current) => !current);
                setBulkImportResult(null);
                setBulkImportFile(null);
              }}
              className="px-5 py-3 bg-green-600 hover:bg-green-700 text-white rounded-lg font-semibold"
            >
              {showBulkImport ? "Cancel" : "Bulk Import"}
            </button>
          </div>
        </div>
        {errorMessage && (
          <div className="mb-6 rounded-lg border border-red-500 bg-red-500/10 p-4 text-sm text-red-200">
            <div className="flex items-center justify-between gap-4">
              <span>{errorMessage}</span>
              <button
                onClick={fetchTeachers}
                className="px-3 py-1 bg-red-600 hover:bg-red-700 text-white rounded"
              >
                Retry
              </button>
            </div>
          </div>
        )}
        {showBulkImport && (
          <div className="mb-8 p-6 bg-slate-800 rounded-lg border border-slate-700">
            <h2 className="text-2xl font-bold text-white mb-4">Bulk Import Teachers</h2>
            <p className="text-slate-400 mb-6">
              Upload a CSV or Excel file with columns: firstName, lastName, email, and optional governmentEmail. Leave governmentEmail blank if unavailable. Legacy name, email files are also supported. Temporary passwords are emailed to new teachers.
            </p>

            <form onSubmit={handleBulkImport} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-300 mb-2">CSV or Excel File *</label>
                <input
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  onChange={(e) => setBulkImportFile(e.target.files?.[0] || null)}
                  className="w-full px-4 py-2 bg-slate-700 border border-slate-600 rounded-lg text-white focus:outline-none focus:border-blue-500 file:bg-blue-600 file:text-white file:px-4 file:py-2 file:rounded file:border-0 file:cursor-pointer file:mr-4"
                  required
                />
              </div>

              <div className="bg-slate-700/50 p-4 rounded-lg border border-slate-600">
                <p className="text-sm text-slate-300 mb-3">CSV Format Example:</p>
                <pre className="text-xs text-slate-400 overflow-x-auto">
                firstName,lastName,email,governmentEmail
                John,Doe,john@school.edu,john.doe@gov.ph
                Jane,Smith,jane@school.edu,
                </pre>
              </div>

              <button
                type="submit"
                disabled={bulkImporting}
                className="px-6 py-2 bg-green-600 hover:bg-green-700 text-white rounded-lg font-medium disabled:opacity-50"
              >
                {bulkImporting ? "Importing..." : "Import Teachers"}
              </button>
            </form>

            {bulkImportResult && (
              <div className="mt-6 space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div className="p-4 bg-green-500/20 border border-green-500/50 rounded-lg">
                    <p className="text-green-300 text-sm font-medium">Successfully Added</p>
                    <p className="text-2xl font-bold text-green-400">{bulkImportResult.success}</p>
                  </div>
                  {bulkImportResult.failed > 0 && (
                    <div className="p-4 bg-red-500/20 border border-red-500/50 rounded-lg">
                      <p className="text-red-300 text-sm font-medium">Failed</p>
                      <p className="text-2xl font-bold text-red-400">{bulkImportResult.failed}</p>
                    </div>
                  )}
                </div>

                {bulkImportResult.created?.length > 0 && (
                  <div className="bg-slate-700/50 p-4 rounded-lg border border-slate-600">
                    <p className="text-white font-semibold mb-3">Successfully Created Teachers:</p>
                    <div className="space-y-2 max-h-48 overflow-y-auto">
                      {bulkImportResult.created.map((teacher: any, idx: number) => (
                        <div key={idx} className="text-sm text-slate-300 p-2 bg-slate-800 rounded flex flex-col gap-1">
                          <div className="flex justify-between items-center gap-3">
                            <span>{teacher.name}</span>
                            <span className="font-mono text-green-400 font-medium">{teacher.email}</span>
                          </div>
                          {teacher.emailSent ? (
                            <div className="text-xs text-emerald-300">Temporary password emailed to this teacher.</div>
                          ) : teacher.temporaryPassword ? (
                            <div className="text-xs text-amber-300">Email failed. Temporary password: <span className="font-mono text-amber-200">{teacher.temporaryPassword}</span></div>
                          ) : (
                            <div className="text-xs text-amber-300">{teacher.emailError || "Existing account was linked; its password was not changed."}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {bulkImportResult.errors?.length > 0 && (
                  <div className="bg-red-500/10 p-4 rounded-lg border border-red-500/30">
                    <p className="text-red-300 font-semibold mb-3">Import Errors:</p>
                    <div className="space-y-2 max-h-48 overflow-y-auto">
                      {bulkImportResult.errors.map((error: any, idx: number) => (
                        <div key={idx} className="text-sm text-red-300 p-2 bg-red-900/20 rounded">
                          <p className="font-medium">Row {error.row}: {error.name}</p>
                          <p className="text-red-400 text-xs">{error.error}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {successMessage && !showForm && (
          <div className="mb-6 rounded-lg border border-emerald-500 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
            {successMessage}
          </div>
        )}
        {/* Pending teacher signup requests */}
        <div className="mb-6 overflow-hidden rounded-xl border border-amber-500/30 bg-slate-800">
          <div className="flex items-center justify-between border-b border-slate-700 bg-slate-900 px-6 py-4">
            <h2 className="text-lg font-bold text-white">
              Pending Teacher Requests{" "}
              <span className="font-normal text-slate-400">({signupRequests.length})</span>
            </h2>
            <button
              type="button"
              onClick={() => void fetchSignupRequests()}
              disabled={signupRequestsLoading}
              className="rounded-lg border border-slate-600 px-3 py-1.5 text-sm font-medium text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {signupRequestsLoading ? "Refreshing..." : "Refresh"}
            </button>
          </div>
          {signupRequestError ? (
            <div className="p-5 text-sm text-red-200" role="alert">
              {signupRequestError}
            </div>
          ) : signupRequestsLoading ? (
            <div className="p-5 text-sm text-slate-400">Loading requests...</div>
          ) : signupRequests.length === 0 ? (
            <div className="p-5 text-sm text-slate-400">There are no pending teacher requests.</div>
          ) : (
            <div className="divide-y divide-slate-700">
              {signupRequests.map((request) => (
                <div
                  key={request.id}
                  className="flex flex-col gap-3 px-6 py-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-white">{request.name}</p>
                    <p className="break-all text-sm text-slate-300">{request.email}</p>
                    <p className="mt-1 text-xs text-slate-500">
                      Requested {new Date(request.createdAt).toLocaleDateString()}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <button
                      type="button"
                      onClick={() => void handleSignupRequestAction(request.id, "approve")}
                      disabled={signupRequestActionId !== null}
                      className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {signupRequestActionId === request.id ? "Working..." : "Approve"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSignupRequestAction(request.id, "reject")}
                      disabled={signupRequestActionId !== null}
                      className="rounded-lg border border-slate-500 bg-slate-700 px-3 py-2 text-sm font-semibold text-slate-100 transition hover:bg-slate-600 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        {/* Teachers Table */}
        <div className="bg-slate-800 border border-slate-700 rounded-xl overflow-hidden">
          {!loading && filteredTeachers.length >= 0 && (
            <div className="px-6 py-4 border-b border-slate-700 bg-slate-900">
              <h3 className="text-lg font-bold text-white">
                Registered Teachers <span className="text-slate-400 font-normal">({filteredTeachers.length})</span>
              </h3>
            </div>
          )}
          {loading ? (
            <div className="p-8 text-center text-slate-400">Loading teachers...</div>
          ) : teachers.length === 0 ? (
            <div className="p-12 text-center">
              <div className="text-6xl mb-4">📚</div>
              <h3 className="text-xl font-bold text-white mb-2">No Teachers Yet</h3>
              <p className="text-slate-400 mb-4">
                Teachers appear here after an administrator approves their signup request or adds them directly.
              </p>
              <p className="text-sm text-slate-500">
                Share the signup link above to invite teachers to register.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[800px] table-fixed">
                <colgroup>
                  <col className="w-[14%]" />
                  <col className="w-[11%]" />
                  <col className="w-[11%]" />
                  <col className="w-[28%]" />
                  <col className="w-[14%]" />
                  <col className="w-[22%]" />
                </colgroup>
                <thead>
                  <tr className="border-b border-slate-700 bg-slate-900">
                    <th className="whitespace-nowrap px-2 py-2 text-left text-xs font-semibold text-slate-300">Teacher ID</th>
                    <th className="whitespace-nowrap px-2 py-2 text-left text-xs font-semibold text-slate-300">First Name</th>
                    <th className="whitespace-nowrap px-2 py-2 text-left text-xs font-semibold text-slate-300">Last Name</th>
                    <th className="whitespace-nowrap px-2 py-2 text-left text-xs font-semibold text-slate-300">Email</th>
                    <th className="whitespace-nowrap px-2 py-2 text-left text-xs font-semibold text-slate-300">Created</th>
                    <th className="whitespace-nowrap px-2 py-2 text-center text-xs font-semibold text-slate-300">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTeachers.map((teacher) => (
                    <tr key={teacher.id} className="border-b border-slate-700 hover:bg-slate-700/50">
                      <td className="whitespace-nowrap px-2 py-2 font-mono text-xs text-blue-300">{teacher.teacherId}</td>
                      <td className="px-2 py-2 text-xs text-white">{teacher.user.name.trim().split(/\s+/)[0]}</td>
                      <td className="px-2 py-2 text-xs text-white">{teacher.user.name.trim().split(/\s+/).slice(1).join(" ") || "-"}</td>
                      <td className="break-all px-2 py-2 text-xs text-slate-400">{teacher.user.email}</td>
                      <td className="whitespace-nowrap px-2 py-2 text-xs text-slate-400">
                        {new Date(teacher.createdAt).toLocaleDateString()}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-center">
                        <button
                          onClick={() => handleEdit(teacher)}
                          className="mr-1 rounded bg-indigo-600 px-2 py-1 text-xs text-white hover:bg-indigo-700"
                        >
                          Edit
                        </button>
                        <button
                          onClick={() => handleDelete(teacher.id)}
                          className="rounded bg-red-600 px-2 py-1 text-xs text-white hover:bg-red-700"
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
