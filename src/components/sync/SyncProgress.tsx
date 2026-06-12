import * as React from 'react';
import {
  Loader2,
  Wifi,
  Handshake,
  RefreshCw,
  ArrowLeftRight,
  Database,
  GitMerge,
  CheckCircle2,
  XCircle,
  AlertTriangle,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';
import { cn } from '@/lib/utils';
import type { SyncProgress, SyncMode } from '@/sync/types';

const phaseConfig: Record<
  SyncProgress['phase'],
  { label: string; icon: React.ComponentType<{ className?: string }>; color: string }
> = {
  idle: { label: '等待开始', icon: Wifi, color: 'text-slate-400' },
  pairing: { label: '设备配对中', icon: Handshake, color: 'text-blue-500' },
  connected: { label: '已连接', icon: Wifi, color: 'text-green-500' },
  negotiating: { label: '协商同步参数', icon: RefreshCw, color: 'text-blue-500' },
  transferring: { label: '数据传输中', icon: ArrowLeftRight, color: 'text-primary' },
  merging: { label: '合并数据', icon: GitMerge, color: 'text-accent' },
  completed: { label: '同步完成', icon: CheckCircle2, color: 'text-green-600' },
  error: { label: '同步失败', icon: XCircle, color: 'text-red-500' },
};

export interface SyncProgressProps {
  progress: SyncProgress;
  mode: SyncMode;
  className?: string;
}

export const SyncProgressView: React.FC<SyncProgressProps> = ({ progress, mode, className }) => {
  const phases: Array<SyncProgress['phase']> = ['pairing', 'connected', 'negotiating', 'transferring', 'merging', 'completed'];
  const currentIndex = phases.indexOf(progress.phase);

  const getModeLabel = () => {
    switch (mode) {
      case 'unilateral_push':
        return '单向推送（本设备 → 对端设备）';
      case 'unilateral_pull':
        return '单向拉取（对端设备 → 本设备）';
      case 'bidirectional':
        return '双向同步';
    }
  };

  const percentage = progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0;

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Database className="w-5 h-5 text-primary" />
          同步进度
        </CardTitle>
        <CardDescription>
          {getModeLabel()}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        {/* 步骤指示器 */}
        <div className="flex items-center justify-between">
          {phases.map((phase, index) => {
            const config = phaseConfig[phase];
            const Icon = config.icon;
            const isDone = currentIndex > index && phase !== 'error';
            const isCurrent = currentIndex === index;
            const isError = progress.phase === 'error' && index === phases.length - 1;

            return (
              <React.Fragment key={phase}>
                <div className="flex flex-col items-center gap-2">
                  <div
                    className={cn(
                      'w-10 h-10 rounded-full flex items-center justify-center transition-all duration-300',
                      isDone && 'bg-green-100',
                      isCurrent && !isError && 'bg-primary/10 ring-2 ring-primary/30',
                      isError && 'bg-red-100',
                      !isDone && !isCurrent && !isError && 'bg-slate-100',
                    )}
                  >
                    {isDone ? (
                      <CheckCircle2 className="w-5 h-5 text-green-600" />
                    ) : isError ? (
                      <AlertTriangle className="w-5 h-5 text-red-500" />
                    ) : (
                      <Icon className={cn('w-5 h-5', isCurrent ? 'text-primary' : 'text-slate-400')} />
                    )}
                  </div>
                  <span
                    className={cn(
                      'text-xs font-medium transition-colors',
                      isDone && 'text-green-600',
                      isCurrent && !isError && 'text-primary',
                      isError && 'text-red-500',
                      !isDone && !isCurrent && !isError && 'text-slate-400',
                    )}
                  >
                    {config.label}
                  </span>
                </div>
                {index < phases.length - 1 && (
                  <div
                    className={cn(
                      'flex-1 h-0.5 mx-1 rounded transition-colors',
                      index < currentIndex ? 'bg-green-400' : 'bg-slate-200',
                    )}
                  />
                )}
              </React.Fragment>
            );
          })}
        </div>

        {/* 进度条 */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-sm">
            <span className="text-slate-600">{progress.message}</span>
            <span className="font-medium text-slate-700">
              {progress.current > 0 || progress.total > 0
                ? `${progress.current} / ${progress.total}`
                : ''}
            </span>
          </div>
          <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
            <div
              className={cn(
                'h-full rounded-full transition-all duration-300',
                progress.phase === 'error' ? 'bg-red-500' : 'bg-gradient-to-r from-primary to-accent',
              )}
              style={{ width: `${Math.max(percentage, progress.phase !== 'idle' ? 5 : 0)}%` }}
            />
          </div>
        </div>

        {/* 加载指示器 */}
        {(progress.phase === 'pairing' ||
          progress.phase === 'negotiating' ||
          progress.phase === 'transferring' ||
          progress.phase === 'merging') && (
          <div className="flex items-center justify-center gap-2 text-sm text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-primary" />
            <span>正在处理，请稍候...</span>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

SyncProgressView.displayName = 'SyncProgressView';

export default SyncProgressView;
