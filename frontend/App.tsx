/** @jsxRuntime automatic */
/* eslint-disable react-perf/jsx-no-new-object-as-prop */

import { lazy, Suspense } from 'react'
import { Routes, Route } from 'react-router-dom'
import './appTheme.css'
import { Toaster } from './lib/shadcn/sonner'
import { ErrorBoundary } from './components/ErrorBoundary'
import AppLayout from './components/AppLayout'
import Login from './pages/auth/Login'
import ForgotPassword from './pages/auth/ForgotPassword'
import ResetPassword from './pages/auth/ResetPassword'
import AuthConfirm from './pages/auth/AuthConfirm'
import Welcome from './pages/auth/Welcome'
import { RequireAuth } from './auth/AuthProvider'
import { AuthSplash } from './auth/AuthLayout'

const Overview = lazy(() => import('./pages/Overview'))
const CaseManagement = lazy(() => import('./pages/CaseManagement'))
const CaseDetailPage = lazy(() => import('./pages/CaseDetail'))
const WebsiteInquiry = lazy(() => import('./pages/WebsiteInquiry'))
const AiCaseIntelligence = lazy(() => import('./pages/AiCaseIntelligence'))
const AiCommandCenter = lazy(() => import('./pages/AiCommandCenter'))
const DocumentIntelligence = lazy(() => import('./pages/DocumentIntelligence'))
const LegalResearch = lazy(() => import('./pages/LegalResearch'))
const DocumentGeneration = lazy(() => import('./pages/DocumentGeneration'))
const ClientCommunications = lazy(() => import('./pages/ClientCommunications'))
const AgentWorkflows = lazy(() => import('./pages/AgentWorkflows'))
const ApprovalCenter = lazy(() => import('./pages/ApprovalCenter'))
const Analytics = lazy(() => import('./pages/Analytics'))
const Integrations = lazy(() => import('./pages/Integrations'))
const Settings = lazy(() => import('./pages/Settings'))
const TeamAccess = lazy(() => import('./pages/TeamAccess'))
const McpSettings = lazy(() => import('./pages/McpSettings'))
const SalesforcePage = lazy(() => import('./pages/SalesforcePage'))
const GmailSettings = lazy(() => import('./pages/GmailSettings'))
const KnowledgeBase = lazy(() => import('./pages/KnowledgeBase'))
const OAuthConsent = lazy(() => import('./pages/auth/OAuthConsent'))

export default function App() {
  return (
    <ErrorBoundary>
      <div style={{ minHeight: '100vh' }}>
        <Suspense fallback={<AuthSplash />}>
          <Routes>
            {/* Signed-out and onboarding screens */}
            <Route path="/login" element={<Login />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route path="/auth/confirm" element={<AuthConfirm />} />
            <Route path="/welcome" element={<Welcome />} />
            {/* OAuth 2.1 consent for external MCP clients (Supabase Auth authorization path) */}
            <Route path="/oauth/consent" element={<RequireAuth fallback={<AuthSplash />}><OAuthConsent /></RequireAuth>} />

            {/* Workspace: signed in with an active membership (or local demo mode) */}
            <Route element={<RequireAuth fallback={<AuthSplash />}><AppLayout /></RequireAuth>}>
              <Route path="/" element={<Overview />} />
              <Route path="/cases" element={<CaseManagement />} />
              <Route path="/cases/:caseId" element={<CaseDetailPage />} />
              <Route path="/website-inquiry" element={<WebsiteInquiry />} />
              <Route path="/ai-case-intelligence" element={<AiCaseIntelligence />} />
              <Route path="/ai-command-center" element={<AiCommandCenter />} />
              <Route path="/documents" element={<DocumentIntelligence />} />
              <Route path="/research" element={<LegalResearch />} />
          <Route path="/knowledge" element={<KnowledgeBase />} />
              <Route path="/document-generation" element={<DocumentGeneration />} />
              <Route path="/communications" element={<ClientCommunications />} />
              <Route path="/workflows" element={<AgentWorkflows />} />
              <Route path="/approvals" element={<ApprovalCenter />} />
              <Route path="/analytics" element={<Analytics />} />
              <Route path="/integrations" element={<Integrations />} />
              <Route path="/integrations/salesforce" element={<SalesforcePage />} />
              <Route path="/integrations/gmail" element={<GmailSettings />} />
              <Route path="/mcp" element={<McpSettings />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/team" element={<TeamAccess />} />
              <Route path="*" element={<Overview />} />
            </Route>
          </Routes>
        </Suspense>
        <Toaster position="bottom-right" richColors />
      </div>
    </ErrorBoundary>
  )
}
