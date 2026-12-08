/** @jsxRuntime automatic */
/* eslint-disable react-perf/jsx-no-new-object-as-prop */

import { Routes, Route } from 'react-router-dom'
import './appTheme.css'
import { Toaster } from './lib/shadcn/sonner'
import AppLayout from './components/AppLayout'
import Overview from './pages/Overview'
import CaseManagement from './pages/CaseManagement'
import CaseDetailPage from './pages/CaseDetail'
import AiCaseIntelligence from './pages/AiCaseIntelligence'
import AiCommandCenter from './pages/AiCommandCenter'
import DocumentIntelligence from './pages/DocumentIntelligence'
import LegalResearch from './pages/LegalResearch'
import DocumentGeneration from './pages/DocumentGeneration'
import ClientCommunications from './pages/ClientCommunications'
import AgentWorkflows from './pages/AgentWorkflows'
import ApprovalCenter from './pages/ApprovalCenter'
import Analytics from './pages/Analytics'
import Integrations from './pages/Integrations'
import Settings from './pages/Settings'
import TeamAccess from './pages/TeamAccess'
import Login from './pages/auth/Login'
import ForgotPassword from './pages/auth/ForgotPassword'
import ResetPassword from './pages/auth/ResetPassword'
import AuthConfirm from './pages/auth/AuthConfirm'
import Welcome from './pages/auth/Welcome'
import { RequireAuth } from './auth/AuthProvider'
import { AuthSplash } from './auth/AuthLayout'

export default function App() {
  return (
    <div style={{ minHeight: '100vh' }}>
      <Routes>
        {/* Signed-out and onboarding screens */}
        <Route path="/login" element={<Login />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/auth/confirm" element={<AuthConfirm />} />
        <Route path="/welcome" element={<Welcome />} />

        {/* Workspace: signed in with an active membership (or local demo mode) */}
        <Route element={<RequireAuth fallback={<AuthSplash />}><AppLayout /></RequireAuth>}>
          <Route path="/" element={<Overview />} />
          <Route path="/cases" element={<CaseManagement />} />
          <Route path="/cases/:caseId" element={<CaseDetailPage />} />
          <Route path="/ai-case-intelligence" element={<AiCaseIntelligence />} />
          <Route path="/ai-command-center" element={<AiCommandCenter />} />
          <Route path="/documents" element={<DocumentIntelligence />} />
          <Route path="/research" element={<LegalResearch />} />
          <Route path="/document-generation" element={<DocumentGeneration />} />
          <Route path="/communications" element={<ClientCommunications />} />
          <Route path="/workflows" element={<AgentWorkflows />} />
          <Route path="/approvals" element={<ApprovalCenter />} />
          <Route path="/analytics" element={<Analytics />} />
          <Route path="/integrations" element={<Integrations />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/team" element={<TeamAccess />} />
          <Route path="*" element={<Overview />} />
        </Route>
      </Routes>
      <Toaster position="bottom-right" richColors />
    </div>
  )
}
