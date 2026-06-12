import * as React from 'react';
import {
  CheckCircle2,
  XCircle,
  PlusCircle,
  RefreshCw,
  SkipForward,
  AlertTriangle,
  FileAudio,
  FileText,
  Clock,
  ArrowRightLeft,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import type { SyncResult, SyncMode } from '@/sync/types';
import { formatBytes, formatDuration } from '@/sync/utils';

export interface SyncResultViewProps {
  result: SyncResult;
  onRestart: () => void;
  className?: string;
}

const getModeLabel = (mode: SyncMode): string => {
  switch (mode) {
    case 'unilateral_push':
      return '单向推送';
    case 'unilateral_pull':
      return '单向拉取';
    case 'bidirectional':
      return '双向同步';
  }
};

export const SyncResultView: React.FC<SyncResultViewProps> = ({ result, onRestart, className }) => {
  const { success, mode, stats, error } = result;

  const totalRecords = stats.recordsAdded + stats.recordsUpdated + stats.recordsSkipped;
  const totalEvidence = stats.evidenceAdded + stats.evidenceUpdated + stats.evidenceSkipped;

  return (
    <Card className={cn(!success && 'border-red-200', className)}>
      <CardHeader>
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              {success ? (
                <>
                  <CheckCircle2 className="w-5 h-5 text-green-600" />
                  同步完成
                </>
              ) : (
                <>
                  <XCircle className="w-5 h-5 text-red-500" />
                  同步失败
                </>
              )}
            </CardTitle>
            <CardDescription>
              模式: {getModeLabel(mode)}
              {success && (
                <span className="ml-2">耗时 {formatDuration(stats.durationMs)}</span>
              )}
            </CardDescription>
          </div>
          {success && stats.bytesTransferred > 0 && (
            <span className="text-sm text-slate-500">
              传输 {formatBytes(stats.bytesTransferred)}
            </span>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        {!success && error && (
          <div className="p-4 rounded-lg bg-red-50 border border-red-200 flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-red-500 shrink-0 mt-0.5" />
            <div>
              <p className="font-medium text-red-700">同步过程中出现错误</p>
              <p className="text-sm text-red-600 mt-1">{error}</p>
            </div>
          </div>
        )}

        {success && (
          <>
            {/* 记录统计 */}
            <div className="space-y-3">
              <h4 className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                <FileText className="w-4 h-4 text-primary" />
                噪音记录
                {totalRecords > 0 && (
                  <span className="text-xs font-normal text-slate-400">共处理 {totalRecords} 条</span>
                )}
              </h4>
              <div className="grid grid-cols-3 gap-3">
                <StatCard
                  icon={PlusCircle}
                  iconColor="text-green-600"
                  iconBg="bg-green-50"
                  label="新增"
                  value={stats.recordsAdded}
                />
                <StatCard
                  icon={RefreshCw}
                  iconColor="text-blue-600"
                  iconBg="bg-blue-50"
                  label="更新"
                  value={stats.recordsUpdated}
                />
                <StatCard
                  icon={SkipForward}
                  iconColor="text-slate-600"
                  iconBg="bg-slate-50"
                  label="跳过"
                  value={stats.recordsSkipped}
                  subValue={
                    stats.recordsConflicted > 0
                      ? `${stats.recordsConflicted} 条冲突`
                      : undefined
                  }
                />
              </div>
            </div>

            {/* 证据统计 */}
            <div className="space-y-3">
              <h4 className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                <FileAudio className="w-4 h-4 text-accent" />
                证据材料
                {totalEvidence > 0 && (
                  <span className="text-xs font-normal text-slate-400">共处理 {totalEvidence} 条</span>
                )}
              </h4>
              <div className="grid grid-cols-3 gap-3">
                <StatCard
                  icon={PlusCircle}
                  iconColor="text-green-600"
                  iconBg="bg-green-50"
                  label="新增"
                  value={stats.evidenceAdded}
                />
                <StatCard
                  icon={RefreshCw}
                  iconColor="text-blue-600"
                  iconBg="bg-blue-50"
                  label="更新"
                  value={stats.evidenceUpdated}
                />
                <StatCard
                  icon={SkipForward}
                  iconColor="text-slate-600"
                  iconBg="bg-slate-50"
                  label="跳过"
                  value={stats.evidenceSkipped}
                />
              </div>
            </div>

            {/* 详情摘要 */}
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center gap-2 text-sm text-slate-600">
                <ArrowRightLeft className="w-4 h-4 text-slate-400" />
                <span>同步模式:</span>
                <span className="font-medium text-slate-700">{getModeLabel(mode)}</span>
              </div>
              <div className="flex items-center gap-2 text-sm text-slate-600">
                <Clock className="w-4 h-4 text-slate-400" />
                <span>总耗时:</span>
                <span className="font-medium text-slate-700">{formatDuration(stats.durationMs)}</span>
              </div>
              {stats.bytesTransferred > 0 && (
                <div className="flex items-center gap-2 text-sm text-slate-600">
                  <FileText className="w-4 h-4 text-slate-400" />
                  <span>数据量:</span>
                  <span className="font-medium text-slate-700">{formatBytes(stats.bytesTransferred)}</span>
                </div>
              )}
            </div>
          </>
        )}

        {/* 操作按钮 */}
        <div className="flex justify-center pt-2">
          <Button variant="primary" onClick={onRestart}>
            {success ? '再次同步' : '重新尝试'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};

interface StatCardProps {
  icon: React.ComponentType<{ className?: string }>;
  iconColor: string;
  iconBg: string;
  label: string;
  value: number;
  subValue?: string;
}

const StatCard: React.FC<StatCardProps> = ({ icon: Icon, iconColor, iconBg, label, value, subValue }) => (
  <div className="p-3 rounded-xl bg-white border border-slate-200">
    <div className="flex items-center gap-2">
      <div className={cn('w-8 h-8 rounded-lg flex items-center justify-center', iconBg)}>
        <Icon className={cn('w-4 h-4', iconColor)} />
      </div>
      <div>
        <p className="text-lg font-bold text-slate-900 leading-tight">{value}</p>
        <p className="text-xs text-slate-500">{label}</p>
      </div>
    </div>
    {subValue && (
      <p className="mt-1 text-xs text-amber-600 bg-amber-50 px-2 py-0.5 rounded inline-block">
        {subValue}
      </p>
    )}
  </div>
);

SyncResultView.displayName = 'SyncResultView';

export default SyncResultView;
