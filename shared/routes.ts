import { z } from 'zod';
import {
  insertSchoolRegistrySchema,
  schoolRegistry,
  insertReferralSchema,
  referrals,
  students,
  insertStudentSchema,
  studentsProcessed,
  imports,
} from './schema';

export const PIN_SCAN_BATCH_SIZE = 25;

const schoolImportSchema = z.object({
  schoolRegistry: z.array(insertSchoolRegistrySchema).min(1),
});

const schoolImportResponseSchema = z.object({
  created: z.number(),
  updated: z.number(),
  skipped: z.number(),
  schoolRegistry: z.array(z.custom<typeof schoolRegistry.$inferSelect>()),
  issues: z.array(z.string()),
});

const integrationPreviewInputSchema = z.object({
  sourceType: z.enum(["api", "googleSheets"]),
  url: z.string().url(),
  method: z.enum(["GET", "POST"]).default("GET"),
  authMode: z.enum(["none", "bearer", "apiKey"]).default("none"),
  authToken: z.string().optional(),
  apiKeyHeader: z.string().optional(),
  body: z.string().optional(),
});

const integrationPreviewResponseSchema = z.object({
  status: z.number(),
  sourceType: z.enum(["api", "googleSheets"]),
  contentType: z.string(),
  fields: z.array(z.string()),
  records: z.array(z.record(z.unknown())),
  rawPreview: z.unknown().optional(),
  sourceLabel: z.string(),
});

const geocodeSchoolInputSchema = z.object({
  registryId: z.number().int().positive().optional(),
  name: z
    .string({ required_error: "School name is required" })
    .trim()
    .min(2, "School name is required"),
  municipality: z
    .union([z.string(), z.null(), z.undefined()])
    .optional()
    .transform((value) => {
      if (typeof value !== "string") return undefined;
      const trimmed = value.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    }),
  province: z.string().trim().max(255).nullable().optional(),
});

const geocodeSchoolFailureSchema = z.object({
  success: z.literal(false),
  message: z.string(),
});

const geocodeSchoolResponseSchema = z.object({
  success: z.literal(true).optional(),
  latitude: z.number(),
  longitude: z.number(),
  displayName: z.string(),
  source: z.enum(["Google Maps", "Nominatim", "cache", "registry", "alias", "master-directory"]),
  schoolId: z.number().optional(),
  reused: z.boolean().optional(),
  municipality: z.string().nullable().optional(),
  province: z.string().nullable().optional(),
});



const studentSyncRecordSchema = z.object({
  studentNumber: z.string().trim().min(1),
  fullName: z.string().trim().min(1),
  course: z.string().trim().optional().nullable(),
  lastSchoolName: z.string().optional().default(""),
  schoolRegistryId: z.number().int().positive().optional(),
  schoolId: z.string().trim().max(255).optional().nullable(),
  schoolMunicipality: z.string().trim().max(255).optional().nullable(),
  schoolProvince: z.string().trim().max(255).optional().nullable(),
  region: z.string().trim().max(100).optional().nullable(),
  barangayCode: z.string().trim().max(20).optional().nullable(),
  lastSchoolType: z.string().trim().optional().nullable(),
  studentType: z.string().trim().optional().nullable(),
  municipality: z.string().trim().optional().nullable(),
  province: z.string().trim().optional().nullable(),
  barangay: z.string().trim().optional().nullable(),
  address: z.string().trim().optional().nullable(),
  yearLevel: z.string().trim().optional().nullable(),
  contactNumber: z.string().trim().optional().nullable(),
  schedule: z.string().trim().optional().nullable(),
  iskolarNiKap: z.string().trim().optional().nullable(),
  requirements: z.string().trim().optional().nullable(),
  enrollmentStatus: z.string().trim().optional().nullable(),
  enrollmentDate: z.string().trim().optional().nullable(),
  rawPayload: z.record(z.unknown()).optional(),
});

const studentSyncInputSchema = z.object({
  source: z.string().trim().min(1).default("api"),
  records: z.array(studentSyncRecordSchema).min(1),
});

const studentSyncResponseSchema = z.object({
  importId: z.number(),
  processed: z.number(),
  skipped: z.number(),
  failed: z.number(),
  needsReview: z.number().optional(),
  schoolsCreated: z.number(),
  schoolsGeocoded: z.number(),
});

const mappingQueueItemSchema = z.object({
  kind: z.enum(["school", "student"]),
  id: z.number(),
  title: z.string(),
  subtitle: z.string(),
  issues: z.array(z.string()),
  schoolId: z.number().optional(),
});

const batchDeleteInputSchema = z.object({
  ids: z.array(z.number()).min(1, "Please select at least one record to delete"),
});

const studentManagementStatusSchema = z.enum([
  "Active",
  "Enrolled",
  "Officially Enrolled",
  "OE",
  "NOE",
  "PULL OUT",
  "Pull Out",
  "Pending",
  "Dropped",
  "Transferred",
  "Graduated",
  "Archived",
  "For Verification",
]);

const studentManagementUpdateSchema = z.object({
  studentNumber: z.string().trim().min(1).optional(),
  fullName: z.string().trim().min(1).optional(),
  course: z.string().trim().nullable().optional(),
  lastSchoolName: z.string().trim().min(1).optional(),
  lastSchoolType: z.string().trim().nullable().optional(),
  municipality: z.string().trim().min(1).optional(),
  province: z.string().trim().min(1).optional(),
  yearLevel: z.string().trim().nullable().optional(),
  enrollmentStatus: studentManagementStatusSchema.optional(),
  enrollmentDate: z.string().trim().nullable().optional(),
});

const batchStudentStatusInputSchema = z.object({
  ids: z.array(z.number()).min(1, "Please select at least one student"),
  enrollmentStatus: studentManagementStatusSchema,
});

const batchDeleteResponseSchema = z.object({
  success: z.boolean(),
  deletedCount: z.number(),
  skippedCount: z.number(),
  message: z.string(),
});

const mapDataInputSchema = z.object({
  scholarships: z.union([z.string(), z.array(z.string())]).optional(),
  programs: z.union([z.string(), z.array(z.string())]).optional(),
});

export const mapDataResponseSchema = z.array(z.object({
  schoolRegistryId: z.number(),
  schoolName: z.string(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  totalStudents: z.number(),
  scholarships: z.record(z.string(), z.number()),
  programs: z.record(z.string(), z.number()),
}));

const verifyMappingInputSchema = z.object({
  schoolRegistryId: z.number(),
  isActive: z.boolean().optional(),
  latitude: z.number().nullable().optional(),
  longitude: z.number().nullable().optional(),
  schoolName: z.string().trim().optional(),
  municipality: z.string().trim().optional(),
  createAlias: z.string().trim().optional(),
});

export const errorSchemas = {
  validation: z.object({
    message: z.string(),
    field: z.string().optional(),
  }),
  notFound: z.object({
    message: z.string(),
  }),
  internal: z.object({
    message: z.string(),
  }),
};

export const api = {
  schoolRegistry: {
    list: {
      method: 'GET' as const,
      path: '/api/schoolRegistry' as const,
      responses: {
        200: z.array(z.custom<typeof schoolRegistry.$inferSelect>()),
      },
    },
    get: {
      method: 'GET' as const,
      path: '/api/schoolRegistry/:id' as const,
      responses: {
        200: z.custom<typeof schoolRegistry.$inferSelect>(),
        404: errorSchemas.notFound,
      },
    },
    create: {
      method: 'POST' as const,
      path: '/api/schoolRegistry' as const,
      input: insertSchoolRegistrySchema,
      responses: {
        201: z.custom<typeof schoolRegistry.$inferSelect>(),
        400: errorSchemas.validation,
      },
    },
    import: {
      method: 'POST' as const,
      path: '/api/schoolRegistry/import' as const,
      input: schoolImportSchema,
      responses: {
        200: schoolImportResponseSchema,
        400: errorSchemas.validation,
      },
    },
    update: {
      method: 'PUT' as const,
      path: '/api/schoolRegistry/:id' as const,
      input: insertSchoolRegistrySchema.partial(),
      responses: {
        200: z.custom<typeof schoolRegistry.$inferSelect>(),
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
    delete: {
      method: 'DELETE' as const,
      path: '/api/schoolRegistry/:id' as const,
      responses: {
        204: z.void(),
        404: errorSchemas.notFound,
      },
    },
    merge: {
      method: 'POST' as const,
      path: '/api/schoolRegistry/:id/merge' as const,
      input: z.object({ targetId: z.number() }),
      responses: {
        200: z.object({ success: z.boolean(), message: z.string() }),
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
    bulkMerge: {
      method: 'POST' as const,
      path: '/api/schoolRegistry/bulkMerge' as const,
      input: z.object({
        pairs: z.array(z.object({
          duplicateId: z.number(),
          targetId: z.number()
        }))
      }),
      responses: {
        200: z.object({ success: z.boolean(), message: z.string(), mergedCount: z.number() }),
        400: errorSchemas.validation,
      },
    },
    batchDelete: {
      method: 'POST' as const,
      path: '/api/schoolRegistry/batch-delete' as const,
      input: batchDeleteInputSchema,
      responses: {
        200: batchDeleteResponseSchema,
        400: errorSchemas.validation,
      },
    },
  },
  integrations: {
    preview: {
      method: 'POST' as const,
      path: '/api/integrations/preview' as const,
      input: integrationPreviewInputSchema,
      responses: {
        200: integrationPreviewResponseSchema,
        400: errorSchemas.validation,
      },
    },
  },
  geocode: {
    school: {
      method: 'POST' as const,
      path: '/api/geocode/school' as const,
      input: geocodeSchoolInputSchema,
      responses: {
        200: geocodeSchoolResponseSchema,
        400: geocodeSchoolFailureSchema,
        404: geocodeSchoolFailureSchema,
      },
    },
    suggest: {
      method: 'GET' as const,
      path: '/api/geocode/suggest' as const,
      responses: {
        200: z.object({
          registry: z.array(z.custom<typeof schoolRegistry.$inferSelect>()),
        }),
      },
    },
  },
  mapping: {
    queue: {
      method: 'GET' as const,
      path: '/api/mapping/queue' as const,
      responses: {
        200: z.array(mappingQueueItemSchema),
      },
    },
    verify: {
      method: 'POST' as const,
      path: '/api/mapping/verify' as const,
      input: verifyMappingInputSchema,
      responses: {
        200: z.custom<typeof schoolRegistry.$inferSelect>(),
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
  },
  gis: {
    scanPins: {
      method: 'POST' as const,
      path: '/api/admin/gis/scan-pins' as const,
      input: z.object({
        dimension: z.enum(["school", "barangay"]),
        ids: z.array(z.number().int().positive()).min(1).max(PIN_SCAN_BATCH_SIZE),
      }),
      responses: {
        200: z.array(z.object({
          id: z.number().int().positive(),
          status: z.enum(["saved", "already_pinned", "unavailable", "error"]),
        })),
        400: errorSchemas.validation,
      },
    },
    mapData: {
      method: 'GET' as const,
      path: '/api/gis/map-data' as const,
      input: mapDataInputSchema,
      responses: {
        200: mapDataResponseSchema,
      },
    },
    studentsSync: {
      method: 'POST' as const,
      path: '/api/students/sync' as const,
      input: studentSyncInputSchema,
      responses: {
        200: studentSyncResponseSchema,
        400: errorSchemas.validation,
      },
    },
    processedStudents: {
      method: 'GET' as const,
      path: '/api/students/processed' as const,
      responses: {
        200: z.array(z.custom<typeof studentsProcessed.$inferSelect & {
          resolvedSchoolRegistryId: number | null;
          resolvedBarangayRegistryId: number | null;
        }>()),
      },
    },
    batchDeleteStudents: {
      method: 'POST' as const,
      path: '/api/students/processed/batch-delete' as const,
      input: batchDeleteInputSchema,
      responses: {
        200: batchDeleteResponseSchema,
        400: errorSchemas.validation,
      },
    },
    updateProcessedStudent: {
      method: 'PATCH' as const,
      path: '/api/students/processed/:id' as const,
      input: studentManagementUpdateSchema,
      responses: {
        200: z.custom<typeof studentsProcessed.$inferSelect>(),
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
    batchUpdateStudentStatus: {
      method: 'POST' as const,
      path: '/api/students/processed/batch-status' as const,
      input: batchStudentStatusInputSchema,
      responses: {
        200: batchDeleteResponseSchema,
        400: errorSchemas.validation,
      },
    },
    overview: {
      method: 'GET' as const,
      path: '/api/gis/overview' as const,
      responses: {
        200: z.object({
          totalStudentsSynced: z.number(),
          freshmenCount: z.number(),
          transfereeCount: z.number(),
          verifiedSchools: z.number(),
          unmappedSchools: z.number(),
        }),
      },
    },
    importLogs: {
      method: 'GET' as const,
      path: '/api/imports/logs' as const,
      responses: {
        200: z.array(z.custom<typeof imports.$inferSelect>()),
      },
    },
    batchDeleteImports: {
      method: 'POST' as const,
      path: '/api/imports/batch-delete' as const,
      input: batchDeleteInputSchema,
      responses: {
        200: batchDeleteResponseSchema,
        400: errorSchemas.validation,
      },
    },
  },
  schoolsSearch: {
    search: {
      method: 'GET' as const,
      path: '/api/schoolRegistry/search' as const,
      responses: {
        200: z.array(z.custom<typeof schoolRegistry.$inferSelect>()),
      },
    },
  },
  students: {
    list: {
      method: 'GET' as const,
      path: '/api/students' as const,
      responses: {
        200: z.array(z.custom<typeof students.$inferSelect>()),
      },
    },
    getByNumber: {
      method: 'GET' as const,
      path: '/api/students/:studentNumber' as const,
      responses: {
        200: z.custom<typeof students.$inferSelect>(),
        404: errorSchemas.notFound,
      },
    },
    getByCode: {
      method: 'GET' as const,
      path: '/api/students/code/:referralCode' as const,
      responses: {
        200: z.custom<typeof students.$inferSelect>(),
        404: errorSchemas.notFound,
      },
    },
    register: {
      method: 'POST' as const,
      path: '/api/students/register' as const,
      input: insertStudentSchema,
      responses: {
        201: z.custom<typeof students.$inferSelect>(),
        400: errorSchemas.validation,
      },
    },
  },
  referrals: {
    list: {
      method: 'GET' as const,
      path: '/api/referrals' as const,
      responses: {
        200: z.array(z.custom<typeof referrals.$inferSelect>()),
      },
    },
    create: {
      method: 'POST' as const,
      path: '/api/referrals' as const,
      input: insertReferralSchema,
      responses: {
        201: z.custom<typeof referrals.$inferSelect>(),
        400: errorSchemas.validation,
      },
    },
    update: {
      method: 'PATCH' as const,
      path: '/api/referrals/:id' as const,
      input: insertReferralSchema.partial(),
      responses: {
        200: z.custom<typeof referrals.$inferSelect>(),
        400: errorSchemas.validation,
        404: errorSchemas.notFound,
      },
    },
    delete: {
      method: 'DELETE' as const,
      path: '/api/referrals/:id' as const,
      responses: {
        204: z.void(),
        404: errorSchemas.notFound,
      },
    },
  },
};

export function buildUrl(path: string, params?: Record<string, string | number>): string {
  let url = path;
  if (params) {
    Object.entries(params).forEach(([key, value]) => {
      if (url.includes(`:${key}`)) {
        url = url.replace(`:${key}`, String(value));
      }
    });
  }
  return url;
}

export type SchoolInput = z.infer<typeof api.schoolRegistry.create.input>;
export type SchoolResponse = z.infer<typeof api.schoolRegistry.create.responses[201]>;

export type IntegrationPreviewInput = z.infer<typeof api.integrations.preview.input>;
export type IntegrationPreviewResponse = z.infer<typeof api.integrations.preview.responses[200]>;

export type GeocodeSchoolInput = z.infer<typeof api.geocode.school.input>;
export type GeocodeSchoolResponse = z.infer<typeof api.geocode.school.responses[200]>;

export type StudentInput = z.infer<typeof api.students.register.input>;
export type StudentResponse = z.infer<typeof api.students.register.responses[201]>;

export type ReferralInput = z.infer<typeof api.referrals.create.input>;
export type ReferralResponse = z.infer<typeof api.referrals.create.responses[201]>;
export type MapDataResponse = z.infer<typeof api.gis.mapData.responses[200]>;
