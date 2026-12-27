import React, { useEffect, useState } from "react";

interface DeleteSemesterModalProps {
  open: boolean;
  semesterTitle: string;
  academicYearLabel: string;
  courseCount: number;
  onCancel: () => void;
  onConfirm: () => Promise<{ ok: boolean; error?: string }>;
}

const DeleteSemesterModal: React.FC<DeleteSemesterModalProps> = ({
  open,
  semesterTitle,
  academicYearLabel,
  courseCount,
  onCancel,
  onConfirm,
}) => {
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState("");

  // reset state each time the modal opens
  useEffect(() => {
    if (open) {
      setIsDeleting(false);
      setError("");
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isDeleting) onCancel();
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, isDeleting, onCancel]);

  if (!open) return null;

  const handleConfirm = async () => {
    if (isDeleting) return;
    setIsDeleting(true);
    setError("");
    try {
      const result = await onConfirm();
      if (!result.ok) {
        setError(result.error || "Unable to delete semester. Please try again.");
      }
    } catch {
      setError("Unable to delete semester. Please try again.");
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
      onClick={() => { if (!isDeleting) onCancel(); }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-semester-title"
        aria-describedby="delete-semester-desc"
        className="bg-white rounded-xl shadow-xl p-6 w-full max-w-md mx-4"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="delete-semester-title" className="text-xl font-semibold text-gray-900">
          Delete {semesterTitle} {academicYearLabel}?
        </h2>
        <p id="delete-semester-desc" className="mt-3 text-gray-700">
          Deleting a semester is permanent. Are you sure you wish to continue?
        </p>
        {courseCount > 0 && (
          <p className="mt-2 font-medium text-red-700">
            {`${courseCount} ${courseCount === 1 ? "course" : "courses"} will be lost.`}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 text-sm text-red-600">
            {error}
          </p>
        )}
        <div className="mt-6 flex justify-end gap-3">
          <button
            type="button"
            autoFocus
            disabled={isDeleting}
            onClick={onCancel}
            className="px-4 py-2 rounded-md border border-gray-300 text-gray-800 cursor-pointer hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isDeleting}
            onClick={handleConfirm}
            className="px-4 py-2 rounded-md bg-red-600 text-white cursor-pointer hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isDeleting ? "Deleting…" : "Delete semester"}
          </button>
        </div>
      </div>
    </div>
  );
};

export default DeleteSemesterModal;
