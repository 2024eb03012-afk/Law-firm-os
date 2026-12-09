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
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      activity_logs: {
        Row: {
          action: string
          actor_id: string | null
          case_id: string | null
          created_at: string
          details: NonNullable<Json>
          entity_id: string | null
          entity_type: string | null
          id: string
          organization_id: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          case_id?: string | null
          created_at?: string
          details?: NonNullable<Json>
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          organization_id: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          case_id?: string | null
          created_at?: string
          details?: NonNullable<Json>
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          organization_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "activity_logs_actor_id_fkey"
            columns: ["actor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activity_logs_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "case_list"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activity_logs_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activity_logs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_executions: {
        Row: {
          agent_id: string
          agent_version: number | null
          approval_id: string | null
          attempt: number
          case_id: string | null
          created_at: string
          current_step: number
          error: string | null
          finished_at: string | null
          id: string
          idempotency_key: string
          input: NonNullable<Json>
          lease_expires_at: string | null
          lease_owner: string | null
          max_attempts: number
          next_attempt_at: string
          organization_id: string
          output: Json | null
          requested_by: string | null
          started_at: string | null
          state: NonNullable<Json>
          status: Database["public"]["Enums"]["execution_status"]
          updated_at: string
          workflow_execution_id: string | null
        }
        ComputedFields: never
        Insert: {
          agent_id: string
          agent_version?: number | null
          approval_id?: string | null
          attempt?: number
          case_id?: string | null
          created_at?: string
          current_step?: number
          error?: string | null
          finished_at?: string | null
          id?: string
          idempotency_key: string
          input?: NonNullable<Json>
          lease_expires_at?: string | null
          lease_owner?: string | null
          max_attempts?: number
          next_attempt_at?: string
          organization_id: string
          output?: Json | null
          requested_by?: string | null
          started_at?: string | null
          state?: NonNullable<Json>
          status?: Database["public"]["Enums"]["execution_status"]
          updated_at?: string
          workflow_execution_id?: string | null
        }
        Update: {
          agent_id?: string
          agent_version?: number | null
          approval_id?: string | null
          attempt?: number
          case_id?: string | null
          created_at?: string
          current_step?: number
          error?: string | null
          finished_at?: string | null
          id?: string
          idempotency_key?: string
          input?: NonNullable<Json>
          lease_expires_at?: string | null
          lease_owner?: string | null
          max_attempts?: number
          next_attempt_at?: string
          organization_id?: string
          output?: Json | null
          requested_by?: string | null
          started_at?: string | null
          state?: NonNullable<Json>
          status?: Database["public"]["Enums"]["execution_status"]
          updated_at?: string
          workflow_execution_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "agent_executions_organization_id_agent_id_fkey"
            columns: ["organization_id", "agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "agent_executions_organization_id_approval_id_fkey"
            columns: ["organization_id", "approval_id"]
            isOneToOne: false
            referencedRelation: "approvals"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "agent_executions_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "case_list"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "agent_executions_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "agent_executions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_executions_organization_id_workflow_execution_id_fkey"
            columns: ["organization_id", "workflow_execution_id"]
            isOneToOne: false
            referencedRelation: "workflow_executions"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "agent_executions_requested_by_fkey"
            columns: ["requested_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      agents: {
        Row: {
          approval_rules: NonNullable<Json>
          created_at: string
          created_by: string | null
          description: string | null
          effort: string
          enabled: boolean
          id: string
          input_schema: Json | null
          key: string
          max_steps: number
          model: string | null
          name: string
          organization_id: string
          output_schema: Json | null
          required_permission: string
          requires_approval: boolean
          system_prompt: string
          tools: string[]
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          approval_rules?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          description?: string | null
          effort?: string
          enabled?: boolean
          id?: string
          input_schema?: Json | null
          key: string
          max_steps?: number
          model?: string | null
          name: string
          organization_id: string
          output_schema?: Json | null
          required_permission?: string
          requires_approval?: boolean
          system_prompt: string
          tools?: string[]
          updated_at?: string
          version?: number
        }
        Update: {
          approval_rules?: NonNullable<Json>
          created_at?: string
          created_by?: string | null
          description?: string | null
          effort?: string
          enabled?: boolean
          id?: string
          input_schema?: Json | null
          key?: string
          max_steps?: number
          model?: string | null
          name?: string
          organization_id?: string
          output_schema?: Json | null
          required_permission?: string
          requires_approval?: boolean
          system_prompt?: string
          tools?: string[]
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "agents_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agents_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agents_required_permission_fkey"
            columns: ["required_permission"]
            isOneToOne: false
            referencedRelation: "permissions"
            referencedColumns: ["key"]
          },
        ]
      }
      ai_conversations: {
        Row: {
          case_id: string | null
          created_at: string
          id: string
          last_message_at: string | null
          model: string | null
          organization_id: string
          purpose: string
          status: string
          title: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          case_id?: string | null
          created_at?: string
          id?: string
          last_message_at?: string | null
          model?: string | null
          organization_id: string
          purpose?: string
          status?: string
          title?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          case_id?: string | null
          created_at?: string
          id?: string
          last_message_at?: string | null
          model?: string | null
          organization_id?: string
          purpose?: string
          status?: string
          title?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_conversations_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "case_list"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "ai_conversations_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "ai_conversations_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_conversations_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_messages: {
        Row: {
          citations: NonNullable<Json>
          content: NonNullable<Json>
          conversation_id: string
          created_at: string
          feedback: number | null
          feedback_at: string | null
          feedback_note: string | null
          id: string
          model: string | null
          organization_id: string
          role: string
          run_id: string | null
          stop_reason: string | null
          text_content: string | null
        }
        ComputedFields: never
        Insert: {
          citations?: NonNullable<Json>
          content?: NonNullable<Json>
          conversation_id: string
          created_at?: string
          feedback?: number | null
          feedback_at?: string | null
          feedback_note?: string | null
          id?: string
          model?: string | null
          organization_id: string
          role: string
          run_id?: string | null
          stop_reason?: string | null
          text_content?: string | null
        }
        Update: {
          citations?: NonNullable<Json>
          content?: NonNullable<Json>
          conversation_id?: string
          created_at?: string
          feedback?: number | null
          feedback_at?: string | null
          feedback_note?: string | null
          id?: string
          model?: string | null
          organization_id?: string
          role?: string
          run_id?: string | null
          stop_reason?: string | null
          text_content?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_messages_organization_id_conversation_id_fkey"
            columns: ["organization_id", "conversation_id"]
            isOneToOne: false
            referencedRelation: "ai_conversations"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "ai_messages_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_messages_organization_id_run_id_fkey"
            columns: ["organization_id", "run_id"]
            isOneToOne: false
            referencedRelation: "ai_runs"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      ai_model_pricing: {
        Row: {
          active: boolean
          cache_read_per_mtok: number
          cache_write_per_mtok: number
          input_per_mtok: number
          model: string
          output_per_mtok: number
          provider: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          cache_read_per_mtok?: number
          cache_write_per_mtok?: number
          input_per_mtok: number
          model: string
          output_per_mtok: number
          provider?: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          cache_read_per_mtok?: number
          cache_write_per_mtok?: number
          input_per_mtok?: number
          model?: string
          output_per_mtok?: number
          provider?: string
          updated_at?: string
        }
        Relationships: []
      }
      ai_runs: {
        Row: {
          agent_execution_id: string | null
          cache_read_tokens: number
          cache_write_tokens: number
          case_id: string | null
          conversation_id: string | null
          cost_usd: number
          created_at: string
          error: string | null
          fallback_model: string | null
          finished_at: string | null
          id: string
          input_tokens: number
          latency_ms: number | null
          model: string
          organization_id: string
          output_tokens: number
          provider: string
          purpose: string
          request_id: string | null
          started_at: string
          status: string
          stop_reason: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          agent_execution_id?: string | null
          cache_read_tokens?: number
          cache_write_tokens?: number
          case_id?: string | null
          conversation_id?: string | null
          cost_usd?: number
          created_at?: string
          error?: string | null
          fallback_model?: string | null
          finished_at?: string | null
          id?: string
          input_tokens?: number
          latency_ms?: number | null
          model: string
          organization_id: string
          output_tokens?: number
          provider?: string
          purpose?: string
          request_id?: string | null
          started_at?: string
          status?: string
          stop_reason?: string | null
          user_id?: string | null
        }
        Update: {
          agent_execution_id?: string | null
          cache_read_tokens?: number
          cache_write_tokens?: number
          case_id?: string | null
          conversation_id?: string | null
          cost_usd?: number
          created_at?: string
          error?: string | null
          fallback_model?: string | null
          finished_at?: string | null
          id?: string
          input_tokens?: number
          latency_ms?: number | null
          model?: string
          organization_id?: string
          output_tokens?: number
          provider?: string
          purpose?: string
          request_id?: string | null
          started_at?: string
          status?: string
          stop_reason?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_runs_agent_execution_fk"
            columns: ["organization_id", "agent_execution_id"]
            isOneToOne: false
            referencedRelation: "agent_executions"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "ai_runs_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "case_list"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "ai_runs_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "ai_runs_organization_id_conversation_id_fkey"
            columns: ["organization_id", "conversation_id"]
            isOneToOne: false
            referencedRelation: "ai_conversations"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "ai_runs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_runs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_usage: {
        Row: {
          cache_read_tokens: number
          cache_write_tokens: number
          cost_usd: number
          id: string
          input_tokens: number
          model: string
          organization_id: string
          output_tokens: number
          requests: number
          updated_at: string
          usage_date: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          cache_read_tokens?: number
          cache_write_tokens?: number
          cost_usd?: number
          id?: string
          input_tokens?: number
          model: string
          organization_id: string
          output_tokens?: number
          requests?: number
          updated_at?: string
          usage_date: string
          user_id?: string | null
        }
        Update: {
          cache_read_tokens?: number
          cache_write_tokens?: number
          cost_usd?: number
          id?: string
          input_tokens?: number
          model?: string
          organization_id?: string
          output_tokens?: number
          requests?: number
          updated_at?: string
          usage_date?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_usage_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_usage_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      approvals: {
        Row: {
          case_id: string | null
          created_at: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          entity_id: string | null
          entity_type: string | null
          expires_at: string | null
          id: string
          kind: Database["public"]["Enums"]["approval_kind"]
          organization_id: string
          payload: NonNullable<Json>
          requested_by: string | null
          requested_via: string
          risk_level: Database["public"]["Enums"]["risk_level"]
          status: Database["public"]["Enums"]["approval_status"]
          summary: string | null
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          case_id?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          entity_id?: string | null
          entity_type?: string | null
          expires_at?: string | null
          id?: string
          kind: Database["public"]["Enums"]["approval_kind"]
          organization_id: string
          payload?: NonNullable<Json>
          requested_by?: string | null
          requested_via?: string
          risk_level?: Database["public"]["Enums"]["risk_level"]
          status?: Database["public"]["Enums"]["approval_status"]
          summary?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          case_id?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          entity_id?: string | null
          entity_type?: string | null
          expires_at?: string | null
          id?: string
          kind?: Database["public"]["Enums"]["approval_kind"]
          organization_id?: string
          payload?: NonNullable<Json>
          requested_by?: string | null
          requested_via?: string
          risk_level?: Database["public"]["Enums"]["risk_level"]
          status?: Database["public"]["Enums"]["approval_status"]
          summary?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "approvals_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "approvals_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "case_list"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "approvals_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "approvals_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "approvals_requested_by_fkey"
            columns: ["requested_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      case_events: {
        Row: {
          case_id: string
          created_at: string
          created_by: string | null
          description: string | null
          event_date: string
          event_type: string
          id: string
          is_deadline: boolean
          organization_id: string
          source: string
          source_document_id: string | null
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          case_id: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          event_date: string
          event_type: string
          id?: string
          is_deadline?: boolean
          organization_id: string
          source?: string
          source_document_id?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          case_id?: string
          created_at?: string
          created_by?: string | null
          description?: string | null
          event_date?: string
          event_type?: string
          id?: string
          is_deadline?: boolean
          organization_id?: string
          source?: string
          source_document_id?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "case_events_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "case_events_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "case_list"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "case_events_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "case_events_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "case_events_organization_id_source_document_id_fkey"
            columns: ["organization_id", "source_document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["organization_id", "id"]
          },
        ]
      }
      case_members: {
        Row: {
          added_by: string | null
          case_id: string
          created_at: string
          id: string
          organization_id: string
          role: Database["public"]["Enums"]["case_member_role"]
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          added_by?: string | null
          case_id: string
          created_at?: string
          id?: string
          organization_id: string
          role?: Database["public"]["Enums"]["case_member_role"]
          updated_at?: string
          user_id: string
        }
        Update: {
          added_by?: string | null
          case_id?: string
          created_at?: string
          id?: string
          organization_id?: string
          role?: Database["public"]["Enums"]["case_member_role"]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "case_members_added_by_fkey"
            columns: ["added_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "case_members_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "case_list"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "case_members_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "case_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      cases: {
        Row: {
          case_number: string
          case_type: string
          client_id: string | null
          client_name: string | null
          closed_at: string | null
          created_at: string
          created_by: string | null
          department_id: string | null
          description: string | null
          id: string
          intake_date: string | null
          jurisdiction: string | null
          lead_attorney_id: string | null
          organization_id: string
          priority: Database["public"]["Enums"]["case_priority"]
          status: Database["public"]["Enums"]["case_status"]
          title: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          case_number: string
          case_type: string
          client_id?: string | null
          client_name?: string | null
          closed_at?: string | null
          created_at?: string
          created_by?: string | null
          department_id?: string | null
          description?: string | null
          id?: string
          intake_date?: string | null
          jurisdiction?: string | null
          lead_attorney_id?: string | null
          organization_id: string
          priority?: Database["public"]["Enums"]["case_priority"]
          status?: Database["public"]["Enums"]["case_status"]
          title?: string | null
          updated_at?: string
        }
        Update: {
          case_number?: string
          case_type?: string
          client_id?: string | null
          client_name?: string | null
          closed_at?: string | null
          created_at?: string
          created_by?: string | null
          department_id?: string | null
          description?: string | null
          id?: string
          intake_date?: string | null
          jurisdiction?: string | null
          lead_attorney_id?: string | null
          organization_id?: string
          priority?: Database["public"]["Enums"]["case_priority"]
          status?: Database["public"]["Enums"]["case_status"]
          title?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "cases_client_fk"
            columns: ["organization_id", "client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "cases_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cases_lead_attorney_id_fkey"
            columns: ["lead_attorney_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cases_organization_id_department_id_fkey"
            columns: ["organization_id", "department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "cases_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      clients: {
        Row: {
          address: string | null
          created_at: string
          created_by: string | null
          display_name: string
          email: string | null
          external_ref: string | null
          id: string
          kind: Database["public"]["Enums"]["client_kind"]
          notes: string | null
          organization_id: string
          phone: string | null
          preferred_contact: string
          status: Database["public"]["Enums"]["record_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          created_at?: string
          created_by?: string | null
          display_name: string
          email?: string | null
          external_ref?: string | null
          id?: string
          kind?: Database["public"]["Enums"]["client_kind"]
          notes?: string | null
          organization_id: string
          phone?: string | null
          preferred_contact?: string
          status?: Database["public"]["Enums"]["record_status"]
          updated_at?: string
        }
        Update: {
          address?: string | null
          created_at?: string
          created_by?: string | null
          display_name?: string
          email?: string | null
          external_ref?: string | null
          id?: string
          kind?: Database["public"]["Enums"]["client_kind"]
          notes?: string | null
          organization_id?: string
          phone?: string | null
          preferred_contact?: string
          status?: Database["public"]["Enums"]["record_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "clients_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "clients_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      communications: {
        Row: {
          ai_generated: boolean
          approval_id: string | null
          attachments: NonNullable<Json>
          bcc_address: string | null
          body: string | null
          case_id: string
          cc_address: string | null
          channel: Database["public"]["Enums"]["comm_channel"]
          client_id: string | null
          created_at: string
          created_by: string | null
          direction: Database["public"]["Enums"]["comm_direction"]
          error: string | null
          external_message_id: string | null
          from_address: string | null
          id: string
          idempotency_key: string | null
          lease_expires_at: string | null
          next_attempt_at: string | null
          organization_id: string
          provider_thread_id: string | null
          send_attempts: number
          send_result_unknown: boolean
          send_via: string | null
          sender_connection_id: string | null
          sent_at: string | null
          status: Database["public"]["Enums"]["comm_status"]
          subject: string | null
          to_address: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          ai_generated?: boolean
          approval_id?: string | null
          attachments?: NonNullable<Json>
          bcc_address?: string | null
          body?: string | null
          case_id: string
          cc_address?: string | null
          channel?: Database["public"]["Enums"]["comm_channel"]
          client_id?: string | null
          created_at?: string
          created_by?: string | null
          direction?: Database["public"]["Enums"]["comm_direction"]
          error?: string | null
          external_message_id?: string | null
          from_address?: string | null
          id?: string
          idempotency_key?: string | null
          lease_expires_at?: string | null
          next_attempt_at?: string | null
          organization_id: string
          provider_thread_id?: string | null
          send_attempts?: number
          send_result_unknown?: boolean
          send_via?: string | null
          sender_connection_id?: string | null
          sent_at?: string | null
          status?: Database["public"]["Enums"]["comm_status"]
          subject?: string | null
          to_address?: string | null
          updated_at?: string
        }
        Update: {
          ai_generated?: boolean
          approval_id?: string | null
          attachments?: NonNullable<Json>
          bcc_address?: string | null
          body?: string | null
          case_id?: string
          cc_address?: string | null
          channel?: Database["public"]["Enums"]["comm_channel"]
          client_id?: string | null
          created_at?: string
          created_by?: string | null
          direction?: Database["public"]["Enums"]["comm_direction"]
          error?: string | null
          external_message_id?: string | null
          from_address?: string | null
          id?: string
          idempotency_key?: string | null
          lease_expires_at?: string | null
          next_attempt_at?: string | null
          organization_id?: string
          provider_thread_id?: string | null
          send_attempts?: number
          send_result_unknown?: boolean
          send_via?: string | null
          sender_connection_id?: string | null
          sent_at?: string | null
          status?: Database["public"]["Enums"]["comm_status"]
          subject?: string | null
          to_address?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "communications_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "communications_organization_id_approval_id_fkey"
            columns: ["organization_id", "approval_id"]
            isOneToOne: false
            referencedRelation: "approvals"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "communications_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "case_list"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "communications_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "communications_organization_id_client_id_fkey"
            columns: ["organization_id", "client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "communications_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "communications_sender_connection_id_fkey"
            columns: ["sender_connection_id"]
            isOneToOne: false
            referencedRelation: "email_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_updates: {
        Row: {
          applied_at: string | null
          approval_id: string | null
          attempts: number
          changes: NonNullable<Json>
          connection_id: string | null
          created_at: string
          error: string | null
          id: string
          lease_expires_at: string | null
          next_attempt_at: string | null
          object_name: string
          organization_id: string
          record_id: string
          record_label: string | null
          requested_by: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          applied_at?: string | null
          approval_id?: string | null
          attempts?: number
          changes: NonNullable<Json>
          connection_id?: string | null
          created_at?: string
          error?: string | null
          id?: string
          lease_expires_at?: string | null
          next_attempt_at?: string | null
          object_name: string
          organization_id: string
          record_id: string
          record_label?: string | null
          requested_by?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          applied_at?: string | null
          approval_id?: string | null
          attempts?: number
          changes?: NonNullable<Json>
          connection_id?: string | null
          created_at?: string
          error?: string | null
          id?: string
          lease_expires_at?: string | null
          next_attempt_at?: string | null
          object_name?: string
          organization_id?: string
          record_id?: string
          record_label?: string | null
          requested_by?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_updates_approval_id_fkey"
            columns: ["approval_id"]
            isOneToOne: true
            referencedRelation: "approvals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crm_updates_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "integration_connections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crm_updates_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crm_updates_requested_by_fkey"
            columns: ["requested_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      departments: {
        Row: {
          created_at: string
          description: string | null
          id: string
          name: string
          organization_id: string
          status: Database["public"]["Enums"]["record_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          name: string
          organization_id: string
          status?: Database["public"]["Enums"]["record_status"]
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          name?: string
          organization_id?: string
          status?: Database["public"]["Enums"]["record_status"]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "departments_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      document_chunks: {
        Row: {
          case_id: string | null
          chunk_index: number
          content: string
          created_at: string
          document_id: string
          embedding: string | null
          embedding_model: string | null
          id: string
          metadata: NonNullable<Json>
          organization_id: string
          page_from: number | null
          page_to: number | null
          token_count: number | null
        }
        ComputedFields: never
        Insert: {
          case_id?: string | null
          chunk_index: number
          content: string
          created_at?: string
          document_id: string
          embedding?: string | null
          embedding_model?: string | null
          id?: string
          metadata?: NonNullable<Json>
          organization_id: string
          page_from?: number | null
          page_to?: number | null
          token_count?: number | null
        }
        Update: {
          case_id?: string | null
          chunk_index?: number
          content?: string
          created_at?: string
          document_id?: string
          embedding?: string | null
          embedding_model?: string | null
          id?: string
          metadata?: NonNullable<Json>
          organization_id?: string
          page_from?: number | null
          page_to?: number | null
          token_count?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "document_chunks_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "case_list"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "document_chunks_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "document_chunks_organization_id_document_id_fkey"
            columns: ["organization_id", "document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "document_chunks_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      documents: {
        Row: {
          ai_generated: boolean
          approval_id: string | null
          case_id: string | null
          category: string | null
          checksum_sha256: string | null
          content: string | null
          created_at: string
          created_by: string | null
          external_id: string | null
          extracted: NonNullable<Json>
          file_name: string | null
          id: string
          ingest_error: string | null
          ingest_status: Database["public"]["Enums"]["ingest_status"]
          kind: Database["public"]["Enums"]["document_kind"]
          mime_type: string | null
          organization_id: string
          page_count: number | null
          parent_document_id: string | null
          review_status: string
          reviewed_at: string | null
          reviewed_by: string | null
          size_bytes: number | null
          source: string
          source_url: string | null
          status: Database["public"]["Enums"]["document_status"]
          storage_bucket: string | null
          storage_path: string | null
          title: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          ai_generated?: boolean
          approval_id?: string | null
          case_id?: string | null
          category?: string | null
          checksum_sha256?: string | null
          content?: string | null
          created_at?: string
          created_by?: string | null
          external_id?: string | null
          extracted?: NonNullable<Json>
          file_name?: string | null
          id?: string
          ingest_error?: string | null
          ingest_status?: Database["public"]["Enums"]["ingest_status"]
          kind?: Database["public"]["Enums"]["document_kind"]
          mime_type?: string | null
          organization_id: string
          page_count?: number | null
          parent_document_id?: string | null
          review_status?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          size_bytes?: number | null
          source?: string
          source_url?: string | null
          status?: Database["public"]["Enums"]["document_status"]
          storage_bucket?: string | null
          storage_path?: string | null
          title: string
          updated_at?: string
          version?: number
        }
        Update: {
          ai_generated?: boolean
          approval_id?: string | null
          case_id?: string | null
          category?: string | null
          checksum_sha256?: string | null
          content?: string | null
          created_at?: string
          created_by?: string | null
          external_id?: string | null
          extracted?: NonNullable<Json>
          file_name?: string | null
          id?: string
          ingest_error?: string | null
          ingest_status?: Database["public"]["Enums"]["ingest_status"]
          kind?: Database["public"]["Enums"]["document_kind"]
          mime_type?: string | null
          organization_id?: string
          page_count?: number | null
          parent_document_id?: string | null
          review_status?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          size_bytes?: number | null
          source?: string
          source_url?: string | null
          status?: Database["public"]["Enums"]["document_status"]
          storage_bucket?: string | null
          storage_path?: string | null
          title?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "documents_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_organization_id_approval_id_fkey"
            columns: ["organization_id", "approval_id"]
            isOneToOne: false
            referencedRelation: "approvals"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "documents_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "case_list"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "documents_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "documents_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_parent_document_id_fkey"
            columns: ["parent_document_id"]
            isOneToOne: false
            referencedRelation: "documents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      email_connections: {
        Row: {
          connected_at: string | null
          created_at: string
          disconnected_at: string | null
          email_address: string | null
          google_subject: string | null
          id: string
          last_error: string | null
          last_refreshed_at: string | null
          last_used_at: string | null
          organization_id: string
          provider: string
          scopes: string[]
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          connected_at?: string | null
          created_at?: string
          disconnected_at?: string | null
          email_address?: string | null
          google_subject?: string | null
          id?: string
          last_error?: string | null
          last_refreshed_at?: string | null
          last_used_at?: string | null
          organization_id: string
          provider?: string
          scopes?: string[]
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          connected_at?: string | null
          created_at?: string
          disconnected_at?: string | null
          email_address?: string | null
          google_subject?: string | null
          id?: string
          last_error?: string | null
          last_refreshed_at?: string | null
          last_used_at?: string | null
          organization_id?: string
          provider?: string
          scopes?: string[]
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_connections_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_connections_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      email_logs: {
        Row: {
          attempt: number | null
          communication_id: string | null
          connection_id: string | null
          created_at: string
          details: NonNullable<Json>
          duration_ms: number | null
          error: string | null
          event: string
          gmail_message_id: string | null
          gmail_thread_id: string | null
          http_status: number | null
          id: string
          organization_id: string
          status: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          attempt?: number | null
          communication_id?: string | null
          connection_id?: string | null
          created_at?: string
          details?: NonNullable<Json>
          duration_ms?: number | null
          error?: string | null
          event: string
          gmail_message_id?: string | null
          gmail_thread_id?: string | null
          http_status?: number | null
          id?: string
          organization_id: string
          status: string
          user_id?: string | null
        }
        Update: {
          attempt?: number | null
          communication_id?: string | null
          connection_id?: string | null
          created_at?: string
          details?: NonNullable<Json>
          duration_ms?: number | null
          error?: string | null
          event?: string
          gmail_message_id?: string | null
          gmail_thread_id?: string | null
          http_status?: number | null
          id?: string
          organization_id?: string
          status?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "email_logs_communication_id_fkey"
            columns: ["communication_id"]
            isOneToOne: false
            referencedRelation: "communications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_logs_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "email_connections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_logs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_logs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_connections: {
        Row: {
          config: NonNullable<Json>
          connected_at: string | null
          connected_by: string | null
          created_at: string
          created_by: string | null
          credentials_set_at: string | null
          display_name: string | null
          external_account_id: string | null
          id: string
          integration_key: string
          last_error: string | null
          last_error_at: string | null
          last_health_check_at: string | null
          organization_id: string
          scopes: string[]
          status: Database["public"]["Enums"]["connection_status"]
          updated_at: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          config?: NonNullable<Json>
          connected_at?: string | null
          connected_by?: string | null
          created_at?: string
          created_by?: string | null
          credentials_set_at?: string | null
          display_name?: string | null
          external_account_id?: string | null
          id?: string
          integration_key: string
          last_error?: string | null
          last_error_at?: string | null
          last_health_check_at?: string | null
          organization_id: string
          scopes?: string[]
          status?: Database["public"]["Enums"]["connection_status"]
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          config?: NonNullable<Json>
          connected_at?: string | null
          connected_by?: string | null
          created_at?: string
          created_by?: string | null
          credentials_set_at?: string | null
          display_name?: string | null
          external_account_id?: string | null
          id?: string
          integration_key?: string
          last_error?: string | null
          last_error_at?: string | null
          last_health_check_at?: string | null
          organization_id?: string
          scopes?: string[]
          status?: Database["public"]["Enums"]["connection_status"]
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "integration_connections_connected_by_fkey"
            columns: ["connected_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_connections_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_connections_integration_key_fkey"
            columns: ["integration_key"]
            isOneToOne: false
            referencedRelation: "integrations"
            referencedColumns: ["key"]
          },
          {
            foreignKeyName: "integration_connections_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_connections_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_logs: {
        Row: {
          action: string
          connection_id: string | null
          created_at: string
          details: NonNullable<Json>
          duration_ms: number | null
          error: string | null
          http_status: number | null
          id: string
          integration_key: string
          organization_id: string
          status: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          connection_id?: string | null
          created_at?: string
          details?: NonNullable<Json>
          duration_ms?: number | null
          error?: string | null
          http_status?: number | null
          id?: string
          integration_key: string
          organization_id: string
          status: string
          user_id?: string | null
        }
        Update: {
          action?: string
          connection_id?: string | null
          created_at?: string
          details?: NonNullable<Json>
          duration_ms?: number | null
          error?: string | null
          http_status?: number | null
          id?: string
          integration_key?: string
          organization_id?: string
          status?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "integration_logs_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: false
            referencedRelation: "integration_connections"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_logs_integration_key_fkey"
            columns: ["integration_key"]
            isOneToOne: false
            referencedRelation: "integrations"
            referencedColumns: ["key"]
          },
          {
            foreignKeyName: "integration_logs_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "integration_logs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      integrations: {
        Row: {
          auth_type: string
          category: string
          description: string
          docs_url: string | null
          key: string
          name: string
          supports_user_connections: boolean
        }
        ComputedFields: never
        Insert: {
          auth_type: string
          category: string
          description: string
          docs_url?: string | null
          key: string
          name: string
          supports_user_connections?: boolean
        }
        Update: {
          auth_type?: string
          category?: string
          description?: string
          docs_url?: string | null
          key?: string
          name?: string
          supports_user_connections?: boolean
        }
        Relationships: []
      }
      mcp_clients: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          client_id: string
          created_at: string
          created_by: string | null
          enabled: boolean
          id: string
          name: string
          organization_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          client_id: string
          created_at?: string
          created_by?: string | null
          enabled?: boolean
          id?: string
          name: string
          organization_id: string
          updated_at?: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          client_id?: string
          created_at?: string
          created_by?: string | null
          enabled?: boolean
          id?: string
          name?: string
          organization_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "mcp_clients_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mcp_clients_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mcp_clients_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      mcp_servers: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          auth_type: string
          created_at: string
          created_by: string | null
          credentials_set_at: string | null
          enabled: boolean
          id: string
          last_error: string | null
          last_error_at: string | null
          last_seen_at: string | null
          name: string
          organization_id: string
          status: Database["public"]["Enums"]["connection_status"]
          transport: string
          updated_at: string
          url: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          auth_type?: string
          created_at?: string
          created_by?: string | null
          credentials_set_at?: string | null
          enabled?: boolean
          id?: string
          last_error?: string | null
          last_error_at?: string | null
          last_seen_at?: string | null
          name: string
          organization_id: string
          status?: Database["public"]["Enums"]["connection_status"]
          transport?: string
          updated_at?: string
          url: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          auth_type?: string
          created_at?: string
          created_by?: string | null
          credentials_set_at?: string | null
          enabled?: boolean
          id?: string
          last_error?: string | null
          last_error_at?: string | null
          last_seen_at?: string | null
          name?: string
          organization_id?: string
          status?: Database["public"]["Enums"]["connection_status"]
          transport?: string
          updated_at?: string
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "mcp_servers_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mcp_servers_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mcp_servers_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      mcp_tool_calls: {
        Row: {
          arguments: NonNullable<Json>
          case_id: string | null
          client_name: string | null
          created_at: string
          duration_ms: number | null
          error: string | null
          id: string
          oauth_client_id: string | null
          organization_id: string
          server_id: string | null
          source: string
          status: string
          tool_id: string | null
          tool_name: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          arguments?: NonNullable<Json>
          case_id?: string | null
          client_name?: string | null
          created_at?: string
          duration_ms?: number | null
          error?: string | null
          id?: string
          oauth_client_id?: string | null
          organization_id: string
          server_id?: string | null
          source: string
          status: string
          tool_id?: string | null
          tool_name: string
          user_id?: string | null
        }
        Update: {
          arguments?: NonNullable<Json>
          case_id?: string | null
          client_name?: string | null
          created_at?: string
          duration_ms?: number | null
          error?: string | null
          id?: string
          oauth_client_id?: string | null
          organization_id?: string
          server_id?: string | null
          source?: string
          status?: string
          tool_id?: string | null
          tool_name?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "mcp_tool_calls_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "case_list"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "mcp_tool_calls_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "mcp_tool_calls_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mcp_tool_calls_organization_id_server_id_fkey"
            columns: ["organization_id", "server_id"]
            isOneToOne: false
            referencedRelation: "mcp_servers"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "mcp_tool_calls_organization_id_tool_id_fkey"
            columns: ["organization_id", "tool_id"]
            isOneToOne: false
            referencedRelation: "mcp_tools"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "mcp_tool_calls_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mcp_tools: {
        Row: {
          allowed_roles: Database["public"]["Enums"]["org_role"][] | null
          created_at: string
          description: string | null
          enabled: boolean
          id: string
          input_schema: Json | null
          name: string
          organization_id: string
          rate_limit_per_minute: number
          required_permission: string | null
          requires_approval: boolean
          risk_level: Database["public"]["Enums"]["risk_level"]
          server_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          allowed_roles?: Database["public"]["Enums"]["org_role"][] | null
          created_at?: string
          description?: string | null
          enabled?: boolean
          id?: string
          input_schema?: Json | null
          name: string
          organization_id: string
          rate_limit_per_minute?: number
          required_permission?: string | null
          requires_approval?: boolean
          risk_level?: Database["public"]["Enums"]["risk_level"]
          server_id?: string | null
          updated_at?: string
        }
        Update: {
          allowed_roles?: Database["public"]["Enums"]["org_role"][] | null
          created_at?: string
          description?: string | null
          enabled?: boolean
          id?: string
          input_schema?: Json | null
          name?: string
          organization_id?: string
          rate_limit_per_minute?: number
          required_permission?: string | null
          requires_approval?: boolean
          risk_level?: Database["public"]["Enums"]["risk_level"]
          server_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "mcp_tools_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mcp_tools_organization_id_server_id_fkey"
            columns: ["organization_id", "server_id"]
            isOneToOne: false
            referencedRelation: "mcp_servers"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "mcp_tools_required_permission_fkey"
            columns: ["required_permission"]
            isOneToOne: false
            referencedRelation: "permissions"
            referencedColumns: ["key"]
          },
        ]
      }
      notifications: {
        Row: {
          body: string | null
          created_at: string
          entity_id: string | null
          entity_type: string | null
          id: string
          link: string | null
          organization_id: string
          read_at: string | null
          title: string
          type: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          body?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          link?: string | null
          organization_id: string
          read_at?: string | null
          title: string
          type: string
          user_id: string
        }
        Update: {
          body?: string | null
          created_at?: string
          entity_id?: string | null
          entity_type?: string | null
          id?: string
          link?: string | null
          organization_id?: string
          read_at?: string | null
          title?: string
          type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      organization_members: {
        Row: {
          created_at: string
          department_id: string | null
          id: string
          invited_by: string | null
          organization_id: string
          role: Database["public"]["Enums"]["org_role"]
          status: Database["public"]["Enums"]["membership_status"]
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          department_id?: string | null
          id?: string
          invited_by?: string | null
          organization_id: string
          role?: Database["public"]["Enums"]["org_role"]
          status?: Database["public"]["Enums"]["membership_status"]
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          department_id?: string | null
          id?: string
          invited_by?: string | null
          organization_id?: string
          role?: Database["public"]["Enums"]["org_role"]
          status?: Database["public"]["Enums"]["membership_status"]
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "organization_members_invited_by_fkey"
            columns: ["invited_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "organization_members_organization_id_department_id_fkey"
            columns: ["organization_id", "department_id"]
            isOneToOne: false
            referencedRelation: "departments"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "organization_members_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "organization_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      organizations: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          name: string
          slug: string
          status: Database["public"]["Enums"]["record_status"]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          name: string
          slug: string
          status?: Database["public"]["Enums"]["record_status"]
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string
          slug?: string
          status?: Database["public"]["Enums"]["record_status"]
          updated_at?: string
        }
        Relationships: []
      }
      permissions: {
        Row: {
          category: string
          description: string
          key: string
        }
        ComputedFields: never
        Insert: {
          category: string
          description: string
          key: string
        }
        Update: {
          category?: string
          description?: string
          key?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          email: string | null
          full_name: string | null
          id: string
          status: Database["public"]["Enums"]["record_status"]
          title: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          avatar_url?: string | null
          created_at?: string
          email?: string | null
          full_name?: string | null
          id: string
          status?: Database["public"]["Enums"]["record_status"]
          title?: string | null
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          email?: string | null
          full_name?: string | null
          id?: string
          status?: Database["public"]["Enums"]["record_status"]
          title?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      role_permissions: {
        Row: {
          created_at: string
          granted_by: string | null
          organization_id: string
          permission: string
          role: Database["public"]["Enums"]["org_role"]
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          granted_by?: string | null
          organization_id: string
          permission: string
          role: Database["public"]["Enums"]["org_role"]
        }
        Update: {
          created_at?: string
          granted_by?: string | null
          organization_id?: string
          permission?: string
          role?: Database["public"]["Enums"]["org_role"]
        }
        Relationships: [
          {
            foreignKeyName: "role_permissions_granted_by_fkey"
            columns: ["granted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "role_permissions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "role_permissions_permission_fkey"
            columns: ["permission"]
            isOneToOne: false
            referencedRelation: "permissions"
            referencedColumns: ["key"]
          },
        ]
      }
      roles: {
        Row: {
          description: string
          is_admin: boolean
          key: Database["public"]["Enums"]["org_role"]
          name: string
          sort_order: number
        }
        ComputedFields: never
        Insert: {
          description: string
          is_admin?: boolean
          key: Database["public"]["Enums"]["org_role"]
          name: string
          sort_order: number
        }
        Update: {
          description?: string
          is_admin?: boolean
          key?: Database["public"]["Enums"]["org_role"]
          name?: string
          sort_order?: number
        }
        Relationships: []
      }
      super_admins: {
        Row: {
          created_at: string
          granted_by: string | null
          note: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          granted_by?: string | null
          note?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          granted_by?: string | null
          note?: string | null
          user_id?: string
        }
        Relationships: []
      }
      tasks: {
        Row: {
          assignee_id: string | null
          case_id: string | null
          completed_at: string | null
          created_at: string
          created_by: string | null
          description: string | null
          due_date: string | null
          id: string
          organization_id: string
          priority: Database["public"]["Enums"]["case_priority"]
          source: string
          status: Database["public"]["Enums"]["task_status"]
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assignee_id?: string | null
          case_id?: string | null
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          due_date?: string | null
          id?: string
          organization_id: string
          priority?: Database["public"]["Enums"]["case_priority"]
          source?: string
          status?: Database["public"]["Enums"]["task_status"]
          title: string
          updated_at?: string
        }
        Update: {
          assignee_id?: string | null
          case_id?: string | null
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          due_date?: string | null
          id?: string
          organization_id?: string
          priority?: Database["public"]["Enums"]["case_priority"]
          source?: string
          status?: Database["public"]["Enums"]["task_status"]
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tasks_assignee_id_fkey"
            columns: ["assignee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "case_list"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tasks_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "tasks_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicles: {
        Row: {
          case_id: string
          created_at: string
          created_by: string | null
          id: string
          make: string | null
          mileage: number | null
          model: string | null
          notes: string | null
          organization_id: string
          purchase_date: string | null
          purchase_price: number | null
          updated_at: string
          vin: string | null
          warranty_status: string | null
          year: number | null
        }
        ComputedFields: never
        Insert: {
          case_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          make?: string | null
          mileage?: number | null
          model?: string | null
          notes?: string | null
          organization_id: string
          purchase_date?: string | null
          purchase_price?: number | null
          updated_at?: string
          vin?: string | null
          warranty_status?: string | null
          year?: number | null
        }
        Update: {
          case_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          make?: string | null
          mileage?: number | null
          model?: string | null
          notes?: string | null
          organization_id?: string
          purchase_date?: string | null
          purchase_price?: number | null
          updated_at?: string
          vin?: string | null
          warranty_status?: string | null
          year?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "vehicles_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "vehicles_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "case_list"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "vehicles_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "vehicles_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      website_inquiries: {
        Row: {
          assigned_to: string | null
          consultation_type: string
          converted_case_id: string | null
          created_at: string
          created_by: string | null
          email: string | null
          first_name: string
          id: string
          last_name: string
          message: string
          notes: string | null
          organization_id: string
          phone: string | null
          source: string
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assigned_to?: string | null
          consultation_type: string
          converted_case_id?: string | null
          created_at?: string
          created_by?: string | null
          email?: string | null
          first_name: string
          id?: string
          last_name: string
          message: string
          notes?: string | null
          organization_id: string
          phone?: string | null
          source?: string
          status?: string
          updated_at?: string
        }
        Update: {
          assigned_to?: string | null
          consultation_type?: string
          converted_case_id?: string | null
          created_at?: string
          created_by?: string | null
          email?: string | null
          first_name?: string
          id?: string
          last_name?: string
          message?: string
          notes?: string | null
          organization_id?: string
          phone?: string | null
          source?: string
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "website_inquiries_assigned_to_fkey"
            columns: ["assigned_to"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "website_inquiries_converted_case_id_fkey"
            columns: ["converted_case_id"]
            isOneToOne: false
            referencedRelation: "case_list"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "website_inquiries_converted_case_id_fkey"
            columns: ["converted_case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "website_inquiries_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "website_inquiries_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
      workflow_executions: {
        Row: {
          attempt: number
          case_id: string | null
          created_at: string
          current_step: number
          error: string | null
          finished_at: string | null
          id: string
          idempotency_key: string
          input: NonNullable<Json>
          lease_expires_at: string | null
          lease_owner: string | null
          max_attempts: number
          next_attempt_at: string
          organization_id: string
          output: Json | null
          requested_by: string | null
          started_at: string | null
          state: NonNullable<Json>
          status: Database["public"]["Enums"]["execution_status"]
          updated_at: string
          workflow_id: string
          workflow_version: number | null
        }
        ComputedFields: never
        Insert: {
          attempt?: number
          case_id?: string | null
          created_at?: string
          current_step?: number
          error?: string | null
          finished_at?: string | null
          id?: string
          idempotency_key: string
          input?: NonNullable<Json>
          lease_expires_at?: string | null
          lease_owner?: string | null
          max_attempts?: number
          next_attempt_at?: string
          organization_id: string
          output?: Json | null
          requested_by?: string | null
          started_at?: string | null
          state?: NonNullable<Json>
          status?: Database["public"]["Enums"]["execution_status"]
          updated_at?: string
          workflow_id: string
          workflow_version?: number | null
        }
        Update: {
          attempt?: number
          case_id?: string | null
          created_at?: string
          current_step?: number
          error?: string | null
          finished_at?: string | null
          id?: string
          idempotency_key?: string
          input?: NonNullable<Json>
          lease_expires_at?: string | null
          lease_owner?: string | null
          max_attempts?: number
          next_attempt_at?: string
          organization_id?: string
          output?: Json | null
          requested_by?: string | null
          started_at?: string | null
          state?: NonNullable<Json>
          status?: Database["public"]["Enums"]["execution_status"]
          updated_at?: string
          workflow_id?: string
          workflow_version?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "workflow_executions_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "case_list"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "workflow_executions_organization_id_case_id_fkey"
            columns: ["organization_id", "case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "workflow_executions_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workflow_executions_organization_id_workflow_id_fkey"
            columns: ["organization_id", "workflow_id"]
            isOneToOne: false
            referencedRelation: "workflows"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "workflow_executions_requested_by_fkey"
            columns: ["requested_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      workflows: {
        Row: {
          created_at: string
          created_by: string | null
          description: string | null
          enabled: boolean
          id: string
          name: string
          organization_id: string
          steps: NonNullable<Json>
          trigger_config: NonNullable<Json>
          trigger_type: string
          updated_at: string
          version: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          description?: string | null
          enabled?: boolean
          id?: string
          name: string
          organization_id: string
          steps?: NonNullable<Json>
          trigger_config?: NonNullable<Json>
          trigger_type?: string
          updated_at?: string
          version?: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          description?: string | null
          enabled?: boolean
          id?: string
          name?: string
          organization_id?: string
          steps?: NonNullable<Json>
          trigger_config?: NonNullable<Json>
          trigger_type?: string
          updated_at?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "workflows_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workflows_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      case_list: {
        Row: {
          attorney_name: string | null
          case_number: string | null
          case_type: string | null
          client_id: string | null
          client_name: string | null
          created_at: string | null
          id: string | null
          intake_date: string | null
          jurisdiction: string | null
          lead_attorney_id: string | null
          organization_id: string | null
          priority: Database["public"]["Enums"]["case_priority"] | null
          status: Database["public"]["Enums"]["case_status"] | null
          title: string | null
          updated_at: string | null
          vehicle: string | null
          vin: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "cases_client_fk"
            columns: ["organization_id", "client_id"]
            isOneToOne: false
            referencedRelation: "clients"
            referencedColumns: ["organization_id", "id"]
          },
          {
            foreignKeyName: "cases_lead_attorney_id_fkey"
            columns: ["lead_attorney_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cases_organization_id_fkey"
            columns: ["organization_id"]
            isOneToOne: false
            referencedRelation: "organizations"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      accept_invitation: {
        Args: { org: string }
        Returns: {
          created_at: string
          department_id: string | null
          id: string
          invited_by: string | null
          organization_id: string
          role: Database["public"]["Enums"]["org_role"]
          status: Database["public"]["Enums"]["membership_status"]
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "organization_members"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      match_document_chunks: {
        Args: {
          filter_case?: string
          match_count?: number
          org?: string
          query_embedding: string
        }
        Returns: {
          case_id: string
          chunk_id: string
          chunk_index: number
          content: string
          document_id: string
          page_from: number
          page_to: number
          similarity: number
        }[]
      }
    }
    Enums: {
      approval_kind:
        | "communication"
        | "document"
        | "filing"
        | "salesforce_write"
        | "netdocuments_save"
        | "agent_action"
        | "other"
      approval_status:
        | "pending"
        | "approved"
        | "rejected"
        | "cancelled"
        | "expired"
      case_member_role: "lead" | "editor" | "viewer"
      case_priority: "low" | "medium" | "high"
      case_status:
        | "intake"
        | "active"
        | "under_review"
        | "demand_sent"
        | "settlement_discussions"
        | "litigation"
        | "closed_won"
        | "closed_lost"
      client_kind: "individual" | "business"
      comm_channel: "email" | "sms" | "letter" | "phone_note" | "portal"
      comm_direction: "outbound" | "inbound"
      comm_status:
        | "draft"
        | "pending_approval"
        | "approved"
        | "sending"
        | "sent"
        | "failed"
        | "cancelled"
        | "received"
      connection_status:
        | "pending_configuration"
        | "connected"
        | "error"
        | "disconnected"
        | "expired"
      document_kind: "upload" | "draft" | "generated" | "template" | "knowledge"
      document_status:
        | "uploaded"
        | "processing"
        | "ready"
        | "failed"
        | "draft"
        | "pending_approval"
        | "approved"
        | "rejected"
        | "archived"
      execution_status:
        | "queued"
        | "running"
        | "waiting_approval"
        | "succeeded"
        | "failed"
        | "cancelled"
      ingest_status:
        | "not_started"
        | "queued"
        | "processing"
        | "embedded"
        | "failed"
        | "skipped"
      membership_status: "invited" | "active" | "suspended"
      org_role:
        | "owner"
        | "admin"
        | "attorney"
        | "paralegal"
        | "intake_specialist"
        | "operations_manager"
        | "it_admin"
        | "member"
      record_status: "active" | "suspended" | "archived"
      risk_level: "low" | "medium" | "high"
      task_status: "open" | "in_progress" | "blocked" | "done" | "cancelled"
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
      approval_kind: [
        "communication",
        "document",
        "filing",
        "salesforce_write",
        "netdocuments_save",
        "agent_action",
        "other",
      ],
      approval_status: [
        "pending",
        "approved",
        "rejected",
        "cancelled",
        "expired",
      ],
      case_member_role: ["lead", "editor", "viewer"],
      case_priority: ["low", "medium", "high"],
      case_status: [
        "intake",
        "active",
        "under_review",
        "demand_sent",
        "settlement_discussions",
        "litigation",
        "closed_won",
        "closed_lost",
      ],
      client_kind: ["individual", "business"],
      comm_channel: ["email", "sms", "letter", "phone_note", "portal"],
      comm_direction: ["outbound", "inbound"],
      comm_status: [
        "draft",
        "pending_approval",
        "approved",
        "sending",
        "sent",
        "failed",
        "cancelled",
        "received",
      ],
      connection_status: [
        "pending_configuration",
        "connected",
        "error",
        "disconnected",
        "expired",
      ],
      document_kind: ["upload", "draft", "generated", "template", "knowledge"],
      document_status: [
        "uploaded",
        "processing",
        "ready",
        "failed",
        "draft",
        "pending_approval",
        "approved",
        "rejected",
        "archived",
      ],
      execution_status: [
        "queued",
        "running",
        "waiting_approval",
        "succeeded",
        "failed",
        "cancelled",
      ],
      ingest_status: [
        "not_started",
        "queued",
        "processing",
        "embedded",
        "failed",
        "skipped",
      ],
      membership_status: ["invited", "active", "suspended"],
      org_role: [
        "owner",
        "admin",
        "attorney",
        "paralegal",
        "intake_specialist",
        "operations_manager",
        "it_admin",
        "member",
      ],
      record_status: ["active", "suspended", "archived"],
      risk_level: ["low", "medium", "high"],
      task_status: ["open", "in_progress", "blocked", "done", "cancelled"],
    },
  },
} as const
