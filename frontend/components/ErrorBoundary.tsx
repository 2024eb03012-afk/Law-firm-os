import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, RotateCcw } from 'lucide-react'
import { Button } from '../lib/shadcn/button'
import { Card, CardContent, CardHeader, CardTitle } from '../lib/shadcn/card'

type Props = { children: ReactNode }
type State = { hasError: boolean; errorMessage: string | null }

/** Catches unexpected render errors so a single view failure never white-screens the app. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, errorMessage: null }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, errorMessage: error?.message || 'Unexpected workspace error' }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack)
  }

  render() {
    if (!this.state.hasError) return this.props.children
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <Card className="w-full max-w-md">
          <CardHeader>
            <div className="flex items-center gap-3">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-destructive-soft text-destructive">
                <AlertTriangle className="h-5 w-5" />
              </span>
              <CardTitle>Something went wrong</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-sm text-body-foreground">
            <p>
              This screen hit an unexpected error. Your saved records in Supabase are safe.
            </p>
            {import.meta.env.DEV && this.state.errorMessage ? (
              <pre className="overflow-x-auto rounded-lg border border-border bg-secondary p-3 font-mono text-xs text-foreground">
                {this.state.errorMessage}
              </pre>
            ) : null}
            <div className="flex gap-2">
              <Button onClick={() => window.location.reload()}>
                <RotateCcw className="h-4 w-4" /> Reload workspace
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  this.setState({ hasError: false, errorMessage: null })
                  window.location.assign('/')
                }}
              >
                Go to Overview
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }
}
