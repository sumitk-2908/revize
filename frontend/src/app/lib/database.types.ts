export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      admin_audit_log: {
        Row: {
          action: string
          admin_id: string
          created_at: string
          id: string
          metadata: Json | null
          target_id: number | null
        }
        ComputedFields: never
        Insert: {
          action: string
          admin_id: string
          created_at?: string
          id?: string
          metadata?: Json | null
          target_id?: number | null
        }
        Update: {
          action?: string
          admin_id?: string
          created_at?: string
          id?: string
          metadata?: Json | null
          target_id?: number | null
        }
        Relationships: []
      }
      admins: {
        Row: {
          created_at: string | null
          email: string
          id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          email: string
          id?: string
          user_id: string
        }
        Update: {
          created_at?: string | null
          email?: string
          id?: string
          user_id?: string
        }
        Relationships: []
      }
      ai_chat_messages: {
        Row: {
          citations: NonNullable<Json>
          cited: NonNullable<Json>
          content: string
          created_at: string
          id: string
          latency_ms: number | null
          model: string | null
          role: string
          seq: number
          session_id: string
          sources: NonNullable<Json>
          state: string
          total_tokens: number | null
          turn_id: string
          unsupported: boolean
        }
        ComputedFields: never
        Insert: {
          citations?: NonNullable<Json>
          cited?: NonNullable<Json>
          content: string
          created_at?: string
          id?: string
          latency_ms?: number | null
          model?: string | null
          role: string
          seq?: number
          session_id: string
          sources?: NonNullable<Json>
          state?: string
          total_tokens?: number | null
          turn_id?: string
          unsupported?: boolean
        }
        Update: {
          citations?: NonNullable<Json>
          cited?: NonNullable<Json>
          content?: string
          created_at?: string
          id?: string
          latency_ms?: number | null
          model?: string | null
          role?: string
          seq?: number
          session_id?: string
          sources?: NonNullable<Json>
          state?: string
          total_tokens?: number | null
          turn_id?: string
          unsupported?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "ai_chat_messages_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "ai_chat_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_chat_sessions: {
        Row: {
          created_at: string
          document_id: number
          id: string
          source_revision: string | null
          title: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          document_id: number
          id?: string
          source_revision?: string | null
          title?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          document_id?: number
          id?: string
          source_revision?: string | null
          title?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_chat_sessions_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_chat_sessions_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "weekly_trending_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_dispatches: {
        Row: {
          accounted: boolean
          attempt_number: number
          ceiling_rate: number
          created_at: string
          model: string
          provider: string
          request_id: string
          tokens: number
        }
        ComputedFields: never
        Insert: {
          accounted?: boolean
          attempt_number: number
          ceiling_rate: number
          created_at?: string
          model: string
          provider: string
          request_id: string
          tokens: number
        }
        Update: {
          accounted?: boolean
          attempt_number?: number
          ceiling_rate?: number
          created_at?: string
          model?: string
          provider?: string
          request_id?: string
          tokens?: number
        }
        Relationships: [
          {
            foreignKeyName: "ai_dispatches_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "ai_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_requests: {
        Row: {
          actor_id: string
          allowance: string
          charged_tokens: number
          client_request_id: string
          created_at: string
          day_start: string
          document_id: number | null
          draft_id: string | null
          expires_at: string
          feature: string
          fingerprint: string
          first_token_ms: number | null
          id: string
          latency_ms: number | null
          month_start: string
          reserved_tokens: number
          reset_at: string | null
          session_id: string | null
          source_revision: string | null
          state: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          allowance: string
          charged_tokens?: number
          client_request_id: string
          created_at?: string
          day_start: string
          document_id?: number | null
          draft_id?: string | null
          expires_at: string
          feature: string
          fingerprint: string
          first_token_ms?: number | null
          id?: string
          latency_ms?: number | null
          month_start: string
          reserved_tokens: number
          reset_at?: string | null
          session_id?: string | null
          source_revision?: string | null
          state: string
        }
        Update: {
          actor_id?: string
          allowance?: string
          charged_tokens?: number
          client_request_id?: string
          created_at?: string
          day_start?: string
          document_id?: number | null
          draft_id?: string | null
          expires_at?: string
          feature?: string
          fingerprint?: string
          first_token_ms?: number | null
          id?: string
          latency_ms?: number | null
          month_start?: string
          reserved_tokens?: number
          reset_at?: string | null
          session_id?: string | null
          source_revision?: string | null
          state?: string
        }
        Relationships: []
      }
      ai_tutor_practice_sets: {
        Row: {
          actor_id: string
          document_id: number
          expires_at: string
          id: string
          items: NonNullable<Json>
          source_revision: string
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          document_id: number
          expires_at: string
          id: string
          items: NonNullable<Json>
          source_revision: string
        }
        Update: {
          actor_id?: string
          document_id?: number
          expires_at?: string
          id?: string
          items?: NonNullable<Json>
          source_revision?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_tutor_practice_sets_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_tutor_practice_sets_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "weekly_trending_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_usage_logs: {
        Row: {
          attempt_number: number | null
          completion_tokens: number | null
          created_at: string
          document_id: number | null
          error_code: string | null
          estimated_cost_usd: number | null
          feature: string
          id: string
          is_fallback: boolean
          latency_ms: number | null
          model: string
          price_version: string | null
          prompt_tokens: number | null
          provider: string
          request_id: string | null
          status: string
          total_tokens: number | null
          usage_source: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          attempt_number?: number | null
          completion_tokens?: number | null
          created_at?: string
          document_id?: number | null
          error_code?: string | null
          estimated_cost_usd?: number | null
          feature: string
          id?: string
          is_fallback?: boolean
          latency_ms?: number | null
          model: string
          price_version?: string | null
          prompt_tokens?: number | null
          provider: string
          request_id?: string | null
          status: string
          total_tokens?: number | null
          usage_source?: string | null
          user_id?: string | null
        }
        Update: {
          attempt_number?: number | null
          completion_tokens?: number | null
          created_at?: string
          document_id?: number | null
          error_code?: string | null
          estimated_cost_usd?: number | null
          feature?: string
          id?: string
          is_fallback?: boolean
          latency_ms?: number | null
          model?: string
          price_version?: string | null
          prompt_tokens?: number | null
          provider?: string
          request_id?: string | null
          status?: string
          total_tokens?: number | null
          usage_source?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_usage_logs_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_usage_logs_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "weekly_trending_documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_usage_logs_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "ai_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      branches: {
        Row: {
          code: string
          created_at: string | null
          id: number
          name: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string | null
          id?: number
          name: string
        }
        Update: {
          code?: string
          created_at?: string | null
          id?: number
          name?: string
        }
        Relationships: []
      }
      comment_flags: {
        Row: {
          comment_id: string
          created_at: string | null
          description: string | null
          id: string
          reason: Database["public"]["Enums"]["flag_reason"]
          status: Database["public"]["Enums"]["flag_status"] | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          comment_id: string
          created_at?: string | null
          description?: string | null
          id?: string
          reason: Database["public"]["Enums"]["flag_reason"]
          status?: Database["public"]["Enums"]["flag_status"] | null
          user_id: string
        }
        Update: {
          comment_id?: string
          created_at?: string | null
          description?: string | null
          id?: string
          reason?: Database["public"]["Enums"]["flag_reason"]
          status?: Database["public"]["Enums"]["flag_status"] | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "comment_flags_comment_id_fkey"
            columns: ["comment_id"]
            isOneToOne: false
            referencedRelation: "document_comments"
            referencedColumns: ["id"]
          },
        ]
      }
      degrees: {
        Row: {
          created_at: string | null
          id: number
          name: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          id?: number
          name: string
        }
        Update: {
          created_at?: string | null
          id?: number
          name?: string
        }
        Relationships: []
      }
      document_ai_content: {
        Row: {
          created_at: string
          created_by: string | null
          document_id: number
          id: string
          kind: string
          model: string | null
          payload: NonNullable<Json>
          published_at: string | null
          reviewed_by: string | null
          source: string
          status: string
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          document_id: number
          id?: string
          kind: string
          model?: string | null
          payload: NonNullable<Json>
          published_at?: string | null
          reviewed_by?: string | null
          source: string
          status?: string
          version?: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          document_id?: number
          id?: string
          kind?: string
          model?: string | null
          payload?: NonNullable<Json>
          published_at?: string | null
          reviewed_by?: string | null
          source?: string
          status?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "document_ai_content_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "document_ai_content_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "weekly_trending_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      document_ai_triage: {
        Row: {
          confidence: number | null
          created_at: string
          document_id: number
          duplicate_candidates: NonNullable<Json>
          model: string | null
          ocr_issues: string[]
          ocr_quality_score: number | null
          reasoning: string | null
          request_id: string | null
          sampled: boolean
          source_metadata: Json | null
          source_revision: string | null
          suggested_category: string | null
          suggested_module: number | null
          suggested_subject: string | null
          suggested_tags: string[]
        }
        ComputedFields: never
        Insert: {
          confidence?: number | null
          created_at?: string
          document_id: number
          duplicate_candidates?: NonNullable<Json>
          model?: string | null
          ocr_issues?: string[]
          ocr_quality_score?: number | null
          reasoning?: string | null
          request_id?: string | null
          sampled?: boolean
          source_metadata?: Json | null
          source_revision?: string | null
          suggested_category?: string | null
          suggested_module?: number | null
          suggested_subject?: string | null
          suggested_tags?: string[]
        }
        Update: {
          confidence?: number | null
          created_at?: string
          document_id?: number
          duplicate_candidates?: NonNullable<Json>
          model?: string | null
          ocr_issues?: string[]
          ocr_quality_score?: number | null
          reasoning?: string | null
          request_id?: string | null
          sampled?: boolean
          source_metadata?: Json | null
          source_revision?: string | null
          suggested_category?: string | null
          suggested_module?: number | null
          suggested_subject?: string | null
          suggested_tags?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "document_ai_triage_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: true
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "document_ai_triage_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: true
            referencedRelation: "weekly_trending_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      document_analytics: {
        Row: {
          document_id: number
          download_count: number | null
          downvotes: number | null
          last_accessed: string | null
          upvotes: number | null
          view_count: number | null
        }
        ComputedFields: never
        Insert: {
          document_id: number
          download_count?: number | null
          downvotes?: number | null
          last_accessed?: string | null
          upvotes?: number | null
          view_count?: number | null
        }
        Update: {
          document_id?: number
          download_count?: number | null
          downvotes?: number | null
          last_accessed?: string | null
          upvotes?: number | null
          view_count?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "document_analytics_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: true
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "document_analytics_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: true
            referencedRelation: "weekly_trending_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      document_chunks: {
        Row: {
          chunk_index: number
          content: string
          created_at: string
          document_id: number
          embedding_model: string | null
          embedding_profile: string | null
          sarvam_embedding: string | null
          sarvam_embedding_profile: string | null
          generation_id: string | null
          heading: string | null
          id: string
          low_confidence: boolean
          page_number: number | null
          source_end: number | null
          source_revision: string | null
          source_start: number | null
          token_estimate: number
          tsv: unknown
        }
        ComputedFields: never
        Insert: {
          chunk_index: number
          content: string
          created_at?: string
          document_id: number
          embedding_model?: string | null
          embedding_profile?: string | null
          sarvam_embedding?: string | null
          sarvam_embedding_profile?: string | null
          generation_id?: string | null
          heading?: string | null
          id?: string
          low_confidence?: boolean
          page_number?: number | null
          source_end?: number | null
          source_revision?: string | null
          source_start?: number | null
          token_estimate?: number
          tsv?: never
        }
        Update: {
          chunk_index?: number
          content?: string
          created_at?: string
          document_id?: number
          embedding_model?: string | null
          embedding_profile?: string | null
          sarvam_embedding?: string | null
          sarvam_embedding_profile?: string | null
          generation_id?: string | null
          heading?: string | null
          id?: string
          low_confidence?: boolean
          page_number?: number | null
          source_end?: number | null
          source_revision?: string | null
          source_start?: number | null
          token_estimate?: number
          tsv?: never
        }
        Relationships: [
          {
            foreignKeyName: "document_chunks_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "document_chunks_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "weekly_trending_documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "document_chunks_document_id_generation_id_fkey"
            columns: ["document_id", "generation_id"]
            isOneToOne: false
            referencedRelation: "document_generations"
            referencedColumns: ["document_id", "id"]
          },
        ]
      }
      document_comments: {
        Row: {
          content: string
          created_at: string | null
          deleted_by_admin: boolean | null
          deleted_reason: string | null
          document_id: number
          id: string
          is_deleted: boolean | null
          is_pinned: boolean | null
          parent_id: string | null
          updated_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          content: string
          created_at?: string | null
          deleted_by_admin?: boolean | null
          deleted_reason?: string | null
          document_id: number
          id?: string
          is_deleted?: boolean | null
          is_pinned?: boolean | null
          parent_id?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          content?: string
          created_at?: string | null
          deleted_by_admin?: boolean | null
          deleted_reason?: string | null
          document_id?: number
          id?: string
          is_deleted?: boolean | null
          is_pinned?: boolean | null
          parent_id?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "document_comments_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "document_comments_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "weekly_trending_documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "document_comments_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "document_comments"
            referencedColumns: ["id"]
          },
        ]
      }
      document_daily_stats: {
        Row: {
          date: string
          document_id: number
          download_count: number | null
          id: number
          view_count: number | null
        }
        ComputedFields: never
        Insert: {
          date?: string
          document_id: number
          download_count?: number | null
          id?: number
          view_count?: number | null
        }
        Update: {
          date?: string
          document_id?: number
          download_count?: number | null
          id?: number
          view_count?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "document_daily_stats_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "document_daily_stats_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "weekly_trending_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      document_flags: {
        Row: {
          created_at: string | null
          description: string | null
          document_id: number | null
          id: string
          reason: Database["public"]["Enums"]["flag_reason"]
          status: Database["public"]["Enums"]["flag_status"] | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          description?: string | null
          document_id?: number | null
          id?: string
          reason: Database["public"]["Enums"]["flag_reason"]
          status?: Database["public"]["Enums"]["flag_status"] | null
          user_id?: string | null
        }
        Update: {
          created_at?: string | null
          description?: string | null
          document_id?: number | null
          id?: string
          reason?: Database["public"]["Enums"]["flag_reason"]
          status?: Database["public"]["Enums"]["flag_status"] | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "document_flags_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "document_flags_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "weekly_trending_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      document_generations: {
        Row: {
          attempts: number
          available_at: string
          chunker_version: number
          coverage: string | null
          document_id: number
          embedding_profile: string | null
          extraction_version: number
          id: string
          lease: string | null
          retired_at: string | null
          source_revision: string
          state: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          available_at?: string
          chunker_version: number
          coverage?: string | null
          document_id: number
          embedding_profile?: string | null
          extraction_version: number
          id?: string
          lease?: string | null
          retired_at?: string | null
          source_revision: string
          state?: string
        }
        Update: {
          attempts?: number
          available_at?: string
          chunker_version?: number
          coverage?: string | null
          document_id?: number
          embedding_profile?: string | null
          extraction_version?: number
          id?: string
          lease?: string | null
          retired_at?: string | null
          source_revision?: string
          state?: string
        }
        Relationships: [
          {
            foreignKeyName: "document_generations_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "document_generations_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "weekly_trending_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      document_ratings: {
        Row: {
          created_at: string | null
          document_id: number | null
          id: string
          is_useful: boolean
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          document_id?: number | null
          id?: string
          is_useful: boolean
          user_id?: string | null
        }
        Update: {
          created_at?: string | null
          document_id?: number | null
          id?: string
          is_useful?: boolean
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "document_ratings_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "document_ratings_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "weekly_trending_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      documents: {
        Row: {
          ai_revision: string
          category: string
          content_text: string | null
          content_tsv: unknown
          created_at: string | null
          extraction_pages: Json | null
          extraction_partial: boolean
          file_sha256: string | null
          file_size: number | null
          file_url: string
          fts: unknown
          fulfils_request_id: string | null
          id: number
          moderated_by: string | null
          module_id: number | null
          page_count: number | null
          rejection_reason: string | null
          resubmission_count: number | null
          slug: string | null
          status: string | null
          subject: string
          thumbnail_url: string | null
          title: string
          updated_at: string | null
          uploaded_by: string | null
          uploader_name: string | null
        }
        ComputedFields: never
        Insert: {
          ai_revision?: string
          category: string
          content_text?: string | null
          content_tsv?: never
          created_at?: string | null
          extraction_pages?: Json | null
          extraction_partial?: boolean
          file_sha256?: string | null
          file_size?: number | null
          file_url: string
          fts?: never
          fulfils_request_id?: string | null
          id?: number
          moderated_by?: string | null
          module_id?: number | null
          page_count?: number | null
          rejection_reason?: string | null
          resubmission_count?: number | null
          slug?: never
          status?: string | null
          subject: string
          thumbnail_url?: string | null
          title: string
          updated_at?: string | null
          uploaded_by?: string | null
          uploader_name?: string | null
        }
        Update: {
          ai_revision?: string
          category?: string
          content_text?: string | null
          content_tsv?: never
          created_at?: string | null
          extraction_pages?: Json | null
          extraction_partial?: boolean
          file_sha256?: string | null
          file_size?: number | null
          file_url?: string
          fts?: never
          fulfils_request_id?: string | null
          id?: number
          moderated_by?: string | null
          module_id?: number | null
          page_count?: number | null
          rejection_reason?: string | null
          resubmission_count?: number | null
          slug?: never
          status?: string | null
          subject?: string
          thumbnail_url?: string | null
          title?: string
          updated_at?: string | null
          uploaded_by?: string | null
          uploader_name?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "documents_fulfils_request_id_fkey"
            columns: ["fulfils_request_id"]
            isOneToOne: false
            referencedRelation: "resource_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      modules: {
        Row: {
          created_at: string | null
          id: number
          module_number: number
          name: string | null
          subject_id: number | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          id?: number
          module_number: number
          name?: string | null
          subject_id?: number | null
        }
        Update: {
          created_at?: string | null
          id?: number
          module_number?: number
          name?: string | null
          subject_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "modules_subject_id_fkey"
            columns: ["subject_id"]
            isOneToOne: false
            referencedRelation: "subjects"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          created_at: string | null
          id: string
          is_read: boolean | null
          message: string
          related_entity_id: number | null
          title: string
          type: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          id?: string
          is_read?: boolean | null
          message: string
          related_entity_id?: number | null
          title: string
          type: string
          user_id: string
        }
        Update: {
          created_at?: string | null
          id?: string
          is_read?: boolean | null
          message?: string
          related_entity_id?: number | null
          title?: string
          type?: string
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          academic_year: string | null
          branch_id: number | null
          favorite_subjects: string[] | null
          full_name: string | null
          id: string
          preferred_branch: string | null
          year_of_study: number | null
        }
        ComputedFields: never
        Insert: {
          academic_year?: string | null
          branch_id?: number | null
          favorite_subjects?: string[] | null
          full_name?: string | null
          id: string
          preferred_branch?: string | null
          year_of_study?: number | null
        }
        Update: {
          academic_year?: string | null
          branch_id?: number | null
          favorite_subjects?: string[] | null
          full_name?: string | null
          id?: string
          preferred_branch?: string | null
          year_of_study?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "profiles_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
        ]
      }
      resource_request_upvotes: {
        Row: {
          created_at: string
          request_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          request_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          request_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "resource_request_upvotes_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "resource_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      resource_requests: {
        Row: {
          category: string
          created_at: string
          details: string | null
          fulfilled_at: string | null
          fulfilled_by: string | null
          fulfilled_document_id: number | null
          id: string
          module_id: number | null
          requester_name: string | null
          status: string
          subject: string
          title: string
          updated_at: string
          upvote_count: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          category?: string
          created_at?: string
          details?: string | null
          fulfilled_at?: string | null
          fulfilled_by?: string | null
          fulfilled_document_id?: number | null
          id?: string
          module_id?: number | null
          requester_name?: string | null
          status?: string
          subject: string
          title: string
          updated_at?: string
          upvote_count?: number
          user_id: string
        }
        Update: {
          category?: string
          created_at?: string
          details?: string | null
          fulfilled_at?: string | null
          fulfilled_by?: string | null
          fulfilled_document_id?: number | null
          id?: string
          module_id?: number | null
          requester_name?: string | null
          status?: string
          subject?: string
          title?: string
          updated_at?: string
          upvote_count?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "resource_requests_fulfilled_document_id_fkey"
            columns: ["fulfilled_document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "resource_requests_fulfilled_document_id_fkey"
            columns: ["fulfilled_document_id"]
            isOneToOne: false
            referencedRelation: "weekly_trending_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      semesters: {
        Row: {
          degree_id: number | null
          id: number
          semester_number: number
        }
        ComputedFields: never
        Insert: {
          degree_id?: number | null
          id?: number
          semester_number: number
        }
        Update: {
          degree_id?: number | null
          id?: number
          semester_number?: number
        }
        Relationships: [
          {
            foreignKeyName: "semesters_degree_id_fkey"
            columns: ["degree_id"]
            isOneToOne: false
            referencedRelation: "degrees"
            referencedColumns: ["id"]
          },
        ]
      }
      student_bookmarks: {
        Row: {
          created_at: string | null
          document_id: number
          id: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          document_id: number
          id?: number
          user_id: string
        }
        Update: {
          created_at?: string | null
          document_id?: number
          id?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "student_bookmarks_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "student_bookmarks_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "weekly_trending_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      study_activity: {
        Row: {
          activity_date: string
          interaction_count: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          activity_date: string
          interaction_count?: number
          user_id: string
        }
        Update: {
          activity_date?: string
          interaction_count?: number
          user_id?: string
        }
        Relationships: []
      }
      study_history: {
        Row: {
          accessed_at: string
          document_id: number
          id: number
          last_page: number | null
          study_progress: Json | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          accessed_at?: string
          document_id: number
          id?: number
          last_page?: number | null
          study_progress?: Json | null
          user_id: string
        }
        Update: {
          accessed_at?: string
          document_id?: number
          id?: number
          last_page?: number | null
          study_progress?: Json | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "study_history_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "study_history_document_id_fkey"
            columns: ["document_id"]
            isOneToOne: false
            referencedRelation: "weekly_trending_documents"
            referencedColumns: ["id"]
          },
        ]
      }
      study_streaks: {
        Row: {
          current_streak: number | null
          last_active_date: string | null
          longest_streak: number | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          current_streak?: number | null
          last_active_date?: string | null
          longest_streak?: number | null
          user_id: string
        }
        Update: {
          current_streak?: number | null
          last_active_date?: string | null
          longest_streak?: number | null
          user_id?: string
        }
        Relationships: []
      }
      subject_offerings: {
        Row: {
          branch_id: number | null
          created_at: string | null
          id: number
          subject_id: number
          year: number
        }
        ComputedFields: never
        Insert: {
          branch_id?: number | null
          created_at?: string | null
          id?: number
          subject_id: number
          year: number
        }
        Update: {
          branch_id?: number | null
          created_at?: string | null
          id?: number
          subject_id?: number
          year?: number
        }
        Relationships: [
          {
            foreignKeyName: "subject_offerings_branch_id_fkey"
            columns: ["branch_id"]
            isOneToOne: false
            referencedRelation: "branches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subject_offerings_subject_id_fkey"
            columns: ["subject_id"]
            isOneToOne: false
            referencedRelation: "subjects"
            referencedColumns: ["id"]
          },
        ]
      }
      subjects: {
        Row: {
          card_badge: string | null
          card_icon: string | null
          card_layout: string | null
          card_pattern: string | null
          card_span: string | null
          card_theme: string | null
          created_at: string | null
          id: number
          is_non_module: boolean | null
          name: string
          slug: string
        }
        ComputedFields: never
        Insert: {
          card_badge?: string | null
          card_icon?: string | null
          card_layout?: string | null
          card_pattern?: string | null
          card_span?: string | null
          card_theme?: string | null
          created_at?: string | null
          id?: number
          is_non_module?: boolean | null
          name: string
          slug: string
        }
        Update: {
          card_badge?: string | null
          card_icon?: string | null
          card_layout?: string | null
          card_pattern?: string | null
          card_span?: string | null
          card_theme?: string | null
          created_at?: string | null
          id?: number
          is_non_module?: boolean | null
          name?: string
          slug?: string
        }
        Relationships: []
      }
      user_achievements: {
        Row: {
          badge_type: string
          earned_at: string | null
          id: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          badge_type: string
          earned_at?: string | null
          id?: string
          user_id?: string | null
        }
        Update: {
          badge_type?: string
          earned_at?: string | null
          id?: string
          user_id?: string | null
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          role: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          role?: string
          user_id: string
        }
        Update: {
          role?: string
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      discussion_thread_list: { Row: import("./discussion-types").Thread; Relationships: [] }
      discussion_reply_list: { Row: import("./discussion-types").Reply; Relationships: [] }
      weekly_trending_documents: {
        Row: {
          all_time_view_count: number | null
          category: string | null
          created_at: string | null
          downvotes: number | null
          file_size: number | null
          file_url: string | null
          fts: unknown
          id: number | null
          moderated_by: string | null
          module_id: number | null
          page_count: number | null
          rejection_reason: string | null
          resubmission_count: number | null
          status: string | null
          subject: string | null
          thumbnail_url: string | null
          title: string | null
          updated_at: string | null
          uploaded_by: string | null
          uploader_name: string | null
          upvotes: number | null
          weekly_views: number | null
        }
        ComputedFields: never
        Relationships: []
      }
    }
    Functions: import("./discussion-types").DiscussionFunctions & {
      ai_chat: { Args: { p_data: Json; p_op: string }; Returns: Json }
      ai_transition: { Args: { p_data: Json; p_op: string }; Returns: Json }
      ai_tutor_practice: {
        Args: {
          p_actor: string
          p_document_id: number
          p_id: string
          p_items?: Json
          p_revision: string
        }
        Returns: Json
      }
      append_ai_chat_message: {
        Args: {
          p_citations?: Json
          p_content: string
          p_document_id: number
          p_latency_ms?: number
          p_model?: string
          p_role: string
          p_session_id: string
          p_source_revision: string
          p_total_tokens?: number
          p_user_id: string
        }
        Returns: {
          citations: NonNullable<Json>
          cited: NonNullable<Json>
          content: string
          created_at: string
          id: string
          latency_ms: number | null
          model: string | null
          role: string
          seq: number
          session_id: string
          sources: NonNullable<Json>
          state: string
          total_tokens: number | null
          turn_id: string
          unsupported: boolean
        }[]
        SetofOptions: {
          from: "*"
          to: "ai_chat_messages"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      award_achievement: {
        Args: { p_badge: string; p_user_id: string }
        Returns: undefined
      }
      create_ai_chat_session: {
        Args: {
          p_document_id: number
          p_source_revision: string
          p_title?: string
          p_user_id: string
        }
        Returns: {
          created_at: string
          document_id: number
          id: string
          source_revision: string | null
          title: string
          updated_at: string
          user_id: string
        }[]
        SetofOptions: {
          from: "*"
          to: "ai_chat_sessions"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      delete_ai_chat_session: {
        Args: { p_document_id: number; p_session_id: string; p_user_id: string }
        Returns: boolean
      }
      get_admin_analytics_stats: {
        Args: Record<PropertyKey, never>
        Returns: Json
      }
      get_ai_usage_summary: { Args: { p_days?: number }; Returns: Json }
      get_module_counts: {
        Args: { p_subject: string }
        Returns: {
          count: number
          module_id: number
        }[]
      }
      get_subject_counts: {
        Args: Record<PropertyKey, never>
        Returns: {
          count: number
          subject: string
        }[]
      }
      hybrid_search_documents: {
        Args: {
          p_category?: string
          p_match_count?: number
          p_query_text: string
          p_rrf_k?: number
          p_subject?: string
        }
        Returns: {
          category: string
          document_id: number
          match_type: string
          module_id: number
          page_number: number
          score: number
          slug: string
          snippet: string
          subject: string
          title: string
        }[]
      }
      search_documents_hybrid: {
        Args: {
          p_category?: string | null
          p_embedding_profile?: string | null
          p_match_count?: number
          p_query_embedding?: string | null
          p_query_text: string
          p_rrf_k?: number
          p_subject?: string | null
        }
        Returns: {
          category: string
          document_id: number
          match_type: string
          module_id: number | null
          page_number: number | null
          score: number
          slug: string | null
          snippet_content: string
          source_end: number
          source_start: number
          subject: string | null
          title: string
        }[]
      }
      increment_doc_stat: {
        Args: { doc_id: number; stat_type: string }
        Returns: undefined
      }
      list_ai_chat_messages: {
        Args: { p_document_id: number; p_session_id: string; p_user_id: string }
        Returns: {
          citations: NonNullable<Json>
          cited: NonNullable<Json>
          content: string
          created_at: string
          id: string
          latency_ms: number | null
          model: string | null
          role: string
          seq: number
          session_id: string
          sources: NonNullable<Json>
          state: string
          total_tokens: number | null
          turn_id: string
          unsupported: boolean
        }[]
        SetofOptions: {
          from: "*"
          to: "ai_chat_messages"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      list_ai_chat_sessions: {
        Args: { p_document_id: number; p_user_id: string }
        Returns: {
          created_at: string
          document_id: number
          id: string
          source_revision: string | null
          title: string
          updated_at: string
          user_id: string
        }[]
        SetofOptions: {
          from: "*"
          to: "ai_chat_sessions"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      match_document_chunks: {
        Args: {
          p_document_id: number
          p_match_count?: number
          p_query_text: string
          p_rrf_k?: number
        }
        Returns: {
          chunk_index: number
          content: string
          heading: string
          id: string
          match_type: string
          page_number: number
          score: number
          token_estimate: number
        }[]
      }
      publish_ai_content: {
        Args: {
          p_admin_id: string
          p_document_id: number
          p_kind: string
          p_version: number
        }
        Returns: {
          created_at: string
          created_by: string | null
          document_id: number
          id: string
          kind: string
          model: string | null
          payload: NonNullable<Json>
          published_at: string | null
          reviewed_by: string | null
          source: string
          status: string
          version: number
        }
        SetofOptions: {
          from: "*"
          to: "document_ai_content"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      purge_inactive_ai_chats: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      purge_stale_ai_sessions: { Args: { p_before: string }; Returns: number }
      search_index: {
        Args: { p_document_id: number; p_overview: boolean; p_query: string }
        Returns: Json
      }
      toggle_upvote: {
        Args: { p_document_id: number; p_user_id: string }
        Returns: boolean
      }
      update_study_streak: { Args: { p_user_id: string }; Returns: undefined }
    }
    Enums: {
      doccategory: "pyq" | "tutorial_sheet" | "notes" | "syllabus"
      flag_reason: "incorrect" | "duplicate" | "low_quality" | "other"
      flag_status: "pending" | "resolved" | "dismissed"
      reviewstatus: "pending" | "approved" | "rejected"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      doccategory: ["pyq", "tutorial_sheet", "notes", "syllabus"],
      flag_reason: ["incorrect", "duplicate", "low_quality", "other"],
      flag_status: ["pending", "resolved", "dismissed"],
      reviewstatus: ["pending", "approved", "rejected"],
    },
  },
} as const
