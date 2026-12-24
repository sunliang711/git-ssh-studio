import React from 'react';
import { AlertTriangle } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** 单个页面渲染出错时只在内容区提示，侧边栏和其他页面仍可使用。 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div
        role="alert"
        className="space-y-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-6 text-sm text-slate-200"
      >
        <div className="flex items-center gap-2 font-semibold text-rose-300">
          <AlertTriangle className="h-4 w-4" />
          这个页面显示出错了
        </div>
        <p className="text-xs text-slate-400">你的配置文件没有被改动，可以重试或切换到其他页面。</p>
        <pre className="overflow-x-auto rounded-lg bg-slate-950/70 p-3 text-xs text-slate-300">
          {this.state.error.message}
        </pre>
        <button
          type="button"
          onClick={() => this.setState({ error: null })}
          className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
        >
          重试
        </button>
      </div>
    );
  }
}
