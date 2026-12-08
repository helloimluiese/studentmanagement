import { desc, eq } from "drizzle-orm";
import { studentImportKeys, studentsProcessed } from "@shared/schema";
import { normalizeStudentIdentity } from "@shared/studentIdentity";
import { getDb } from "./db";

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];
type ProcessedValues = typeof studentsProcessed.$inferInsert;

export async function writeProcessedStudent(tx: Transaction, values: ProcessedValues) {
  const identity = normalizeStudentIdentity(values.studentNumber);
  if (identity) {
    // Acquire an InnoDB row lock before looking up legacy records, including on an insert.
    await tx.insert(studentImportKeys).values({ studentNumber: identity })
      .onDuplicateKeyUpdate({ set: { studentNumber: identity } });
  }
  const [existing] = identity
    ? await tx.select({
      id: studentsProcessed.id,
      schoolRegistryId: studentsProcessed.schoolRegistryId,
      schoolResolutionMethod: studentsProcessed.schoolResolutionMethod,
      mappingStatus: studentsProcessed.mappingStatus,
      enrollmentStatus: studentsProcessed.enrollmentStatus,
    }).from(studentsProcessed)
      .where(eq(studentsProcessed.studentNumber, values.studentNumber))
      .orderBy(desc(studentsProcessed.id)).limit(1).for("update")
    : [];
  if (existing) {
    const override = existing.schoolResolutionMethod === "override" && existing.schoolRegistryId
      ? { schoolRegistryId: existing.schoolRegistryId, schoolResolutionMethod: "override", mappingStatus: existing.mappingStatus } : {};
    const dropout = existing.enrollmentStatus === "Dropped" ? { enrollmentStatus: "Dropped", archivedAt: null } : {};
    await tx.update(studentsProcessed).set({ ...values, ...override, ...dropout, processedAt: new Date() })
      .where(eq(studentsProcessed.id, existing.id));
  } else if (values.sourceRowKey) {
    await tx.insert(studentsProcessed).values(values).onDuplicateKeyUpdate({ set: { sourceRowKey: values.sourceRowKey } });
  } else {
    await tx.insert(studentsProcessed).values(values);
  }
}
