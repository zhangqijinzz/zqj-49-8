import * as React from 'react';
import {
  Wifi,
  ArrowRight,
  ArrowLeft,
  ArrowLeftRight,
  ShieldCheck,
  Zap,
  RefreshCcw,
  Play,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';
import { DevicePairing } from '@/components/sync/DevicePairing';
import { SyncProgressView } from '@/components/sync/SyncProgress';
import { SyncResultView } from '@/components/sync/SyncResult';
import { WebRTCConnection, type SignalingData } from '@/sync/webrtc';
import { SyncEngine } from '@/sync/syncEngine';
import type { SyncMode, SyncProgress, SyncResult, PeerDevice } from '@/sync/types';
import { createEmptyStats } from '@/sync/utils';
import { useRecordsStore } from '@/store/useRecordsStore';
import { cn } from '@/lib/utils';

type PageStage = 'intro' | 'pairing' | 'mode_select' | 'syncing' | 'result';

interface ModeOption {
  mode: SyncMode;
  title: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  iconColor: string;
  iconBg: string;
  accent: string;
}

const MODE_OPTIONS: ModeOption[] = [
  {
    mode: 'unilateral_push',
    title: '推送到对端',
    description: '将本设备的全部记录和证据发送到对方设备，对方的本地数据不变',
    icon: ArrowRight,
    iconColor: 'text-blue-600',
    iconBg: 'bg-blue-100',
    accent: 'hover:border-blue-400 hover:bg-blue-50/50',
  },
  {
    mode: 'unilateral_pull',
    title: '从对端拉取',
    description: '接收对方设备的记录和证据同步到本机，本机现有数据不会被发送',
    icon: ArrowLeft,
    iconColor: 'text-emerald-600',
    iconBg: 'bg-emerald-100',
    accent: 'hover:border-emerald-400 hover:bg-emerald-50/50',
  },
  {
    mode: 'bidirectional',
    title: '双向合并同步',
    description: '双方互相发送增量数据并自动合并，以最新修改时间为准解决冲突（推荐）',
    icon: ArrowLeftRight,
    iconColor: 'text-primary',
    iconBg: 'bg-primary/10',
    accent: 'hover:border-primary hover:bg-primary/5',
  },
];

const SyncPage: React.FC = () => {
  const [stage, setStage] = React.useState<PageStage>('intro');
  const [selectedMode, setSelectedMode] = React.useState<SyncMode>('bidirectional');

  const [connection] = React.useState(() => new WebRTCConnection());
  const [syncEngine, setSyncEngine] = React.useState<SyncEngine | null>(null);

  const [isConnected, setIsConnected] = React.useState(false);
  const [peerDevice, setPeerDevice] = React.useState<PeerDevice | null>(null);

  const [progress, setProgress] = React.useState<SyncProgress>({
    phase: 'idle',
    current: 0,
    total: 0,
    message: '',
  });
  const [result, setResult] = React.useState<SyncResult | null>(null);

  const importBulk = useRecordsStore((s) => s.importBulk);
  const exportAll = useRecordsStore((s) => s.exportAll);

  React.useEffect(() => {
    connection.setOnConnectionStateChange((connected) => {
      setIsConnected(connected);
      if (connected && stage === 'pairing') {
        setTimeout(() => setStage('mode_select'), 500);
      }
    });
    connection.setOnPeerChange((peer) => {
      setPeerDevice(peer);
    });

    return () => {
      connection.close();
    };
  }, [connection, stage]);

  React.useEffect(() => {
    if (!isConnected) return;

    const engine = new SyncEngine(connection);
    engine.setOnProgress(setProgress);
    engine.setOnResult((r) => {
      setResult(r);
      setStage('result');
    });
    engine.setOnApplyData(async (records, evidence) => {
      importBulk(records, evidence);
    });
    engine.setOnGetLocalData(() => exportAll());

    setSyncEngine(engine);

    return () => {
      setSyncEngine(null);
    };
  }, [isConnected, connection, importBulk, exportAll]);

  const handleHostCreateOffer = async (): Promise<SignalingData> => {
    return await connection.createOffer();
  };

  const handleClientAcceptOffer = async (offer: string): Promise<SignalingData> => {
    return await connection.acceptOffer(offer);
  };

  const handleHostAcceptAnswer = async (answer: string): Promise<void> => {
    await connection.acceptAnswer(answer);
  };

  const handleCancel = () => {
    connection.close();
    setIsConnected(false);
    setPeerDevice(null);
    setStage('intro');
  };

  const handleRestart = () => {
    connection.close();
    setIsConnected(false);
    setPeerDevice(null);
    setProgress({ phase: 'idle', current: 0, total: 0, message: '' });
    setResult(null);
    setStage('intro');
  };

  const handleStartSync = async () => {
    if (!syncEngine) return;
    setProgress({ phase: 'negotiating', current: 0, total: 0, message: '开始同步...' });
    setStage('syncing');
    try {
      await syncEngine.startSync(selectedMode);
    } catch (e) {
      setResult({
        success: false,
        mode: selectedMode,
        stats: { ...createEmptyStats(), durationMs: 0 },
        error: e instanceof Error ? e.message : '同步失败',
      });
      setStage('result');
    }
  };

  const renderIntro = () => (
    <div className="space-y-6">
      {/* 头部介绍卡片 */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-xl">
            <Wifi className="w-6 h-6 text-primary" />
            局域网同步
          </CardTitle>
          <CardDescription className="text-base leading-relaxed">
            让同一 Wi-Fi 网络下的两台设备互相同步噪音记录数据。
            数据通过点对点加密通道直连传输，不会经过任何第三方服务器。
          </CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <FeatureCard
            icon={ShieldCheck}
            title="端到端加密"
            desc="数据在两台设备之间直连传输，不上传云端，保障隐私安全"
            iconColor="text-emerald-600"
            iconBg="bg-emerald-100"
          />
          <FeatureCard
            icon={Zap}
            title="增量同步"
            desc="仅同步新增或修改的记录，节省时间和带宽"
            iconColor="text-amber-600"
            iconBg="bg-amber-100"
          />
          <FeatureCard
            icon={RefreshCcw}
            title="智能冲突合并"
            desc="以最新修改时间为准自动解决数据冲突"
            iconColor="text-blue-600"
            iconBg="bg-blue-100"
          />
        </CardContent>
      </Card>

      {/* 使用步骤 */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">使用步骤</CardTitle>
          <CardDescription>在两台设备上分别打开此页面，按以下步骤操作</CardDescription>
        </CardHeader>
        <CardContent>
          <ol className="space-y-4">
            {[
              { step: 1, title: '设备 A 选择「创建连接」', desc: '生成连接码并提供给设备 B' },
              { step: 2, title: '设备 B 选择「加入连接」', desc: '粘贴设备 A 的连接码，生成应答码' },
              { step: 3, title: '设备 A 输入应答码', desc: '确认建立连接' },
              { step: 4, title: '选择同步模式并开始', desc: '等待同步完成，查看结果摘要' },
            ].map((item) => (
              <li key={item.step} className="flex items-start gap-4">
                <div className="w-8 h-8 rounded-full bg-primary/10 text-primary font-semibold flex items-center justify-center shrink-0">
                  {item.step}
                </div>
                <div>
                  <p className="font-medium text-slate-900">{item.title}</p>
                  <p className="text-sm text-slate-500 mt-0.5">{item.desc}</p>
                </div>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>

      <div className="flex justify-center pt-2">
        <Button
          variant="primary"
          size="lg"
          icon={<Play className="w-5 h-5" />}
          onClick={() => setStage('pairing')}
        >
          开始连接设备
        </Button>
      </div>
    </div>
  );

  const renderModeSelect = () => (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ArrowLeftRight className="w-5 h-5 text-primary" />
          选择同步模式
        </CardTitle>
        <CardDescription>
          已连接到 <span className="font-medium text-slate-700">{peerDevice?.name}</span>，请选择同步方式
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 gap-3">
          {MODE_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const isSelected = selectedMode === opt.mode;
            return (
              <button
                key={opt.mode}
                type="button"
                onClick={() => setSelectedMode(opt.mode)}
                className={cn(
                  'flex items-start gap-4 p-4 rounded-xl border-2 text-left transition-all duration-200',
                  'bg-white',
                  isSelected
                    ? 'border-primary bg-primary/5'
                    : cn('border-slate-200', opt.accent),
                )}
              >
                <div
                  className={cn(
                    'w-10 h-10 rounded-lg flex items-center justify-center shrink-0',
                    opt.iconBg,
                  )}
                >
                  <Icon className={cn('w-5 h-5', opt.iconColor)} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="font-semibold text-slate-900">{opt.title}</p>
                    {isSelected && (
                      <span className="text-xs font-medium text-primary bg-primary/10 px-2 py-0.5 rounded">
                        已选择
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-slate-500">{opt.description}</p>
                </div>
              </button>
            );
          })}
        </div>

        <div className="flex justify-end gap-3 pt-2">
          <Button variant="secondary" onClick={handleRestart}>
            取消连接
          </Button>
          <Button variant="primary" icon={<Play className="w-4 h-4" />} onClick={handleStartSync}>
            开始同步
          </Button>
        </div>
      </CardContent>
    </Card>
  );

  return (
    <div className="space-y-6 max-w-3xl mx-auto">
      {stage === 'intro' && renderIntro()}

      {stage === 'pairing' && (
        <DevicePairing
          isConnected={isConnected}
          peerDevice={peerDevice}
          onHostCreateOffer={handleHostCreateOffer}
          onClientAcceptOffer={handleClientAcceptOffer}
          onHostAcceptAnswer={handleHostAcceptAnswer}
          onCancel={handleCancel}
          onRestart={handleRestart}
        />
      )}

      {stage === 'mode_select' && renderModeSelect()}

      {stage === 'syncing' && (
        <SyncProgressView progress={progress} mode={selectedMode} />
      )}

      {stage === 'result' && result && (
        <SyncResultView result={result} onRestart={handleRestart} />
      )}
    </div>
  );
};

interface FeatureCardProps {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  desc: string;
  iconColor: string;
  iconBg: string;
}

const FeatureCard: React.FC<FeatureCardProps> = ({ icon: Icon, title, desc, iconColor, iconBg }) => (
  <div className="p-4 rounded-xl border border-slate-200 bg-white">
    <div className={cn('w-10 h-10 rounded-lg flex items-center justify-center', iconBg)}>
      <Icon className={cn('w-5 h-5', iconColor)} />
    </div>
    <h4 className="mt-3 font-semibold text-slate-900">{title}</h4>
    <p className="mt-1 text-sm text-slate-500 leading-relaxed">{desc}</p>
  </div>
);

SyncPage.displayName = 'SyncPage';

export default SyncPage;
