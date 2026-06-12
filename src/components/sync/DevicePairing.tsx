import * as React from 'react';
import {
  Wifi,
  Copy,
  Check,
  ArrowRight,
  Monitor,
  Smartphone,
  AlertCircle,
  QrCode,
  ClipboardPaste,
  RefreshCw,
  Radio,
  WifiOff,
  ChevronLeft,
  Zap,
  Loader2,
  Server,
  Settings2,
  X,
  Hash,
  Signal,
  Globe2,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { cn } from '@/lib/utils';
import type { SignalingData } from '@/sync/webrtc';
import { getDeviceName, setDeviceName } from '@/sync/utils';
import { LanDiscovery, type DiscoveredDevice } from '@/sync/discovery';
import {
  WsLanDiscovery,
  type WsDiscoveredDevice,
  buildWsServerUrl,
  DEFAULT_ROOM,
} from '@/sync/wsDiscovery';
import type { PeerDevice } from '@/sync/types';

type PairingView =
  | 'discover'
  | 'server_config'
  | 'manual_select_role'
  | 'manual_host_waiting'
  | 'manual_host_show_offer'
  | 'manual_client_paste_offer'
  | 'manual_client_show_answer'
  | 'connecting';

type DiscoverySource = 'none' | 'broadcast' | 'lan';

const SERVER_CONFIG_KEY = 'sync_ws_server_config';

interface SavedServerConfig {
  host: string;
  port: string;
  room: string;
}

function loadSavedServerConfig(): SavedServerConfig {
  try {
    const raw = localStorage.getItem(SERVER_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SavedServerConfig;
      return parsed;
    }
  } catch {
    // ignore
  }
  return {
    host: window.location.hostname || '127.0.0.1',
    port: '56789',
    room: DEFAULT_ROOM,
  };
}

function saveServerConfig(config: SavedServerConfig) {
  try {
    localStorage.setItem(SERVER_CONFIG_KEY, JSON.stringify(config));
  } catch {
    // ignore
  }
}

export interface DevicePairingProps {
  isConnected: boolean;
  peerDevice: PeerDevice | null;
  onHostCreateOffer: () => Promise<SignalingData>;
  onClientAcceptOffer: (offer: string) => Promise<SignalingData>;
  onHostAcceptAnswer: (answer: string) => Promise<void>;
  onCancel: () => void;
  onRestart: () => void;
  className?: string;
}

export const DevicePairing: React.FC<DevicePairingProps> = ({
  isConnected,
  peerDevice,
  onHostCreateOffer,
  onClientAcceptOffer,
  onHostAcceptAnswer,
  onCancel,
  onRestart,
  className,
}) => {
  const [view, setView] = React.useState<PairingView>('discover');
  const [localDeviceName, setLocalDeviceName] = React.useState(getDeviceName());
  const [isEditingName, setIsEditingName] = React.useState(false);
  const [offerData, setOfferData] = React.useState<string>('');
  const [answerData, setAnswerData] = React.useState<string>('');
  const [pasteOffer, setPasteOffer] = React.useState('');
  const [pasteAnswer, setPasteAnswer] = React.useState('');
  const [copied, setCopied] = React.useState(false);
  const [isProcessing, setIsProcessing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // BroadcastChannel 发现（同浏览器跨标签页）
  const [broadcastDiscovery] = React.useState(() => new LanDiscovery());
  const [broadcastDevices, setBroadcastDevices] = React.useState<DiscoveredDevice[]>([]);
  const [broadcastEnabled, setBroadcastEnabled] = React.useState(false);

  // WebSocket 发现（跨设备局域网）
  const [wsDiscovery] = React.useState(() => new WsLanDiscovery());
  const [wsDevices, setWsDevices] = React.useState<WsDiscoveredDevice[]>([]);
  const [wsConnected, setWsConnected] = React.useState(false);
  const [wsConnecting, setWsConnecting] = React.useState(false);
  const [wsError, setWsError] = React.useState<string | null>(null);

  // 服务器配置
  const [serverConfig, setServerConfig] = React.useState<SavedServerConfig>(() => loadSavedServerConfig());
  const [serverHost, setServerHost] = React.useState(serverConfig.host);
  const [serverPort, setServerPort] = React.useState(serverConfig.port);
  const [serverRoom, setServerRoom] = React.useState(serverConfig.room);

  const [connectingTo, setConnectingTo] = React.useState<
    | { name: string; source: DiscoverySource }
    | null
  >(null);

  // Refs for callbacks in effects
  const handleIncomingBroadcastConnectionRef =
    React.useRef<(fromDevice: DiscoveredDevice, offer: string) => void>();
  const handleIncomingBroadcastAnswerRef =
    React.useRef<(fromDeviceId: string, answer: string) => void>();
  const handleIncomingWsSignalRef =
    React.useRef<(fromDevice: WsDiscoveredDevice, payload: string) => void>();

  // ==== 初始化 BroadcastChannel 发现 ====
  React.useEffect(() => {
    broadcastDiscovery.setOnDeviceListChange((devices) => {
      setBroadcastDevices(devices);
    });

    broadcastDiscovery.setOnConnectionRequest((fromDevice, offer) => {
      handleIncomingBroadcastConnectionRef.current?.(fromDevice, offer);
    });

    broadcastDiscovery.setOnConnectionAnswer((fromDeviceId, answer) => {
      handleIncomingBroadcastAnswerRef.current?.(fromDeviceId, answer);
    });

    const supported = broadcastDiscovery.start();
    setBroadcastEnabled(supported);

    return () => {
      broadcastDiscovery.stop();
    };
  }, [broadcastDiscovery]);

  // ==== 初始化 WebSocket 状态回调 ====
  React.useEffect(() => {
    wsDiscovery.setOnDeviceListChange((devices) => {
      setWsDevices(devices);
    });

    wsDiscovery.setOnConnectionRequest((fromDevice, payload) => {
      handleIncomingWsSignalRef.current?.(fromDevice, payload);
    });

    wsDiscovery.setOnConnectionStatusChange((connected, err) => {
      setWsConnected(connected);
      if (!connected && err) {
        setWsError(err);
      }
      if (connected) {
        setWsError(null);
        setWsConnecting(false);
      }
    });
  }, [wsDiscovery]);

  // ==== 连接状态变化时清理 ====
  React.useEffect(() => {
    if (isConnected && peerDevice) {
      setIsProcessing(false);
      setConnectingTo(null);
      setError(null);
    }
  }, [isConnected, peerDevice]);

  const handleSaveDeviceName = () => {
    if (localDeviceName.trim()) {
      setDeviceName(localDeviceName.trim());
      setIsEditingName(false);
    }
  };

  const handleCopy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      console.error('Copy failed:', e);
    }
  };

  // ==== 连接信令服务器 ====
  const handleConnectWsServer = async () => {
    const host = serverHost.trim();
    const port = serverPort.trim();
    const room = serverRoom.trim() || DEFAULT_ROOM;
    if (!host || !port) {
      setWsError('请填写服务器地址和端口');
      return;
    }

    setWsConnecting(true);
    setWsError(null);
    const config: SavedServerConfig = { host, port, room };
    saveServerConfig(config);
    setServerConfig(config);

    const url = buildWsServerUrl(host, parseInt(port, 10));
    try {
      await wsDiscovery.connect(url, room);
    } catch (e) {
      setWsError(e instanceof Error ? e.message : '连接失败');
      setWsConnecting(false);
    }
  };

  const handleDisconnectWsServer = () => {
    wsDiscovery.disconnect();
    setWsConnected(false);
    setWsDevices([]);
  };

  // ==== 创建 offer ====
  const handleCreateOffer = async () => {
    setIsProcessing(true);
    setError(null);
    try {
      const data = await onHostCreateOffer();
      setOfferData(data.data);
      setView('manual_host_show_offer');
    } catch (e) {
      setError(e instanceof Error ? e.message : '创建连接失败');
    } finally {
      setIsProcessing(false);
    }
  };

  // ==== 接受 offer ====
  const handleAcceptOffer = async (offer?: string) => {
    const offerText = (offer ?? pasteOffer).trim();
    if (!offerText) {
      setError('请粘贴对方提供的连接码');
      return;
    }
    setIsProcessing(true);
    setError(null);
    try {
      const data = await onClientAcceptOffer(offerText);
      setAnswerData(data.data);
      setView('manual_client_show_answer');
    } catch (e) {
      setError(e instanceof Error ? e.message : '连接失败，请检查连接码是否正确');
    } finally {
      setIsProcessing(false);
    }
  };

  // ==== 接受 answer ====
  const handleAcceptAnswer = async (answer?: string) => {
    const answerText = (answer ?? pasteAnswer).trim();
    if (!answerText) {
      setError('请粘贴对方提供的应答码');
      return;
    }
    setIsProcessing(true);
    setError(null);
    try {
      await onHostAcceptAnswer(answerText);
    } catch (e) {
      setError(e instanceof Error ? e.message : '连接失败，请检查应答码是否正确');
    } finally {
      setIsProcessing(false);
    }
  };

  // ==== 连接 BroadcastChannel 发现的设备 ====
  const handleConnectToBroadcastDevice = async (device: DiscoveredDevice) => {
    setConnectingTo({ name: device.name, source: 'broadcast' });
    setView('connecting');
    setError(null);
    try {
      const data = await onHostCreateOffer();
      broadcastDiscovery.sendConnectionRequest(device.id, data.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : '连接失败');
      setView('discover');
      setConnectingTo(null);
    }
  };

  // ==== 连接 WebSocket 发现的设备 ====
  const handleConnectToWsDevice = async (device: WsDiscoveredDevice) => {
    setConnectingTo({ name: device.deviceName, source: 'lan' });
    setView('connecting');
    setError(null);
    try {
      const data = await onHostCreateOffer();
      const offerObj = JSON.parse(data.data);
      wsDiscovery.sendSignal(device.clientId, offerObj);
    } catch (e) {
      setError(e instanceof Error ? e.message : '连接失败');
      setView('discover');
      setConnectingTo(null);
    }
  };

  // ==== 来自 BroadcastChannel 的入站连接请求 ====
  const handleIncomingBroadcastConnection = async (fromDevice: DiscoveredDevice, offer: string) => {
    setConnectingTo({ name: fromDevice.name, source: 'broadcast' });
    setView('connecting');
    setError(null);
    try {
      const data = await onClientAcceptOffer(offer);
      broadcastDiscovery.sendConnectionAnswer(fromDevice.id, data.data);
    } catch (e) {
      setError(e instanceof Error ? e.message : '接受连接失败');
      setView('discover');
      setConnectingTo(null);
    }
  };

  // ==== 来自 BroadcastChannel 的应答 ====
  const handleIncomingBroadcastAnswer = async (_fromDeviceId: string, answer: string) => {
    try {
      await onHostAcceptAnswer(answer);
    } catch (e) {
      setError(e instanceof Error ? e.message : '连接失败');
      setView('discover');
      setConnectingTo(null);
    }
  };

  // ==== 来自 WebSocket 的信令（offer 或 answer） ====
  const handleIncomingWsSignal = async (fromDevice: WsDiscoveredDevice, payload: string) => {
    let parsed: { sdp?: unknown; iceCandidates?: unknown[] };
    try {
      parsed = JSON.parse(payload) as { sdp?: unknown; iceCandidates?: unknown[] };
    } catch {
      console.warn('无法解析信令消息');
      return;
    }

    const isOffer =
      parsed?.sdp &&
      typeof parsed.sdp === 'object' &&
      (parsed.sdp as { type?: string }).type === 'offer';

    if (isOffer) {
      // 收到 offer，作为客户端处理
      setConnectingTo({ name: fromDevice.deviceName, source: 'lan' });
      setView('connecting');
      setError(null);
      try {
        const data = await onClientAcceptOffer(payload);
        const answerObj = JSON.parse(data.data);
        wsDiscovery.sendSignal(fromDevice.clientId, answerObj);
      } catch (e) {
        setError(e instanceof Error ? e.message : '接受连接失败');
        setView('discover');
        setConnectingTo(null);
      }
    } else {
      // 收到 answer，作为主机确认连接
      try {
        await onHostAcceptAnswer(payload);
      } catch (e) {
        setError(e instanceof Error ? e.message : '连接失败');
        setView('discover');
        setConnectingTo(null);
      }
    }
  };

  // Assign refs
  React.useEffect(() => {
    handleIncomingBroadcastConnectionRef.current = handleIncomingBroadcastConnection;
    handleIncomingBroadcastAnswerRef.current = handleIncomingBroadcastAnswer;
    handleIncomingWsSignalRef.current = handleIncomingWsSignal;
  });

  const handleReset = () => {
    setView('discover');
    setOfferData('');
    setAnswerData('');
    setPasteOffer('');
    setPasteAnswer('');
    setError(null);
    setConnectingTo(null);
    onRestart();
  };

  const allDevices: Array<{
    key: string;
    name: string;
    source: DiscoverySource;
    connectAction: () => void | Promise<void>;
  }> = [
    ...wsDevices.map((d) => ({
      key: `ws-${d.clientId}`,
      name: d.deviceName,
      source: 'lan' as const,
      connectAction: () => handleConnectToWsDevice(d),
    })),
    ...broadcastDevices.map((d) => ({
      key: `bc-${d.id}`,
      name: d.name,
      source: 'broadcast' as const,
      connectAction: () => handleConnectToBroadcastDevice(d),
    })),
  ];

  const getSourceBadge = (source: DiscoverySource) => {
    switch (source) {
      case 'lan':
        return (
          <Badge variant="primary" size="sm" className="gap-1">
            <Globe2 className="w-2.5 h-2.5" />
            局域网
          </Badge>
        );
      case 'broadcast':
        return (
          <Badge variant="accent" size="sm" className="gap-1">
            <Monitor className="w-2.5 h-2.5" />
            本机
          </Badge>
        );
      default:
        return null;
    }
  };

  // ==== 渲染：自动发现视图 ====
  const renderDiscoverView = () => (
    <div className="space-y-5">
      {/* 信令服务器配置 */}
      <div className="p-4 rounded-xl border border-slate-200 bg-white">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-slate-500" />
            <h4 className="text-sm font-semibold text-slate-700">
              局域网信令服务器
            </h4>
            {wsConnected ? (
              <Badge variant="success" size="sm" className="gap-1">
                <Wifi className="w-2.5 h-2.5" />
                已连接
              </Badge>
            ) : wsConnecting ? (
              <Badge variant="warning" size="sm" className="gap-1">
                <Loader2 className="w-2.5 h-2.5 animate-spin" />
                连接中
              </Badge>
            ) : (
              <Badge variant="neutral" size="sm" className="gap-1">
                <WifiOff className="w-2.5 h-2.5" />
                未连接
              </Badge>
            )}
          </div>
          <button
            type="button"
            onClick={() => setView('server_config')}
            className="text-xs text-slate-500 hover:text-slate-700 flex items-center gap-1"
          >
            <Settings2 className="w-3 h-3" />
            {wsConnected ? '管理' : '配置'}
          </button>
        </div>

        {!wsConnected && (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="text-xs text-slate-500 mb-1 block">服务器地址</label>
                <input
                  type="text"
                  value={serverHost}
                  onChange={(e) => setServerHost(e.target.value)}
                  placeholder="192.168.1.100"
                  className="w-full px-2 py-1.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/50"
                />
              </div>
              <div>
                <label className="text-xs text-slate-500 mb-1 block">端口</label>
                <input
                  type="text"
                  value={serverPort}
                  onChange={(e) => setServerPort(e.target.value)}
                  placeholder="56789"
                  className="w-full px-2 py-1.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/50"
                />
              </div>
              <div>
                <label className="text-xs text-slate-500 mb-1 block flex items-center gap-1">
                  <Hash className="w-3 h-3" /> 房间号
                </label>
                <input
                  type="text"
                  value={serverRoom}
                  onChange={(e) => setServerRoom(e.target.value)}
                  placeholder="default"
                  className="w-full px-2 py-1.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/50"
                />
              </div>
            </div>
            {wsError && (
              <p className="text-xs text-red-500 flex items-center gap-1">
                <AlertCircle className="w-3 h-3" />
                {wsError}
              </p>
            )}
            <Button
              variant="primary"
              size="sm"
              onClick={handleConnectWsServer}
              loading={wsConnecting}
              icon={<Signal className="w-4 h-4" />}
              className="w-full"
            >
              连接信令服务器
            </Button>
            <p className="text-xs text-slate-400 leading-relaxed">
              💡 提示：在电脑上运行 <code className="bg-slate-100 px-1 rounded">npm run sync-server</code> 启动信令服务器，
              两台设备填相同服务器地址和房间号即可互相发现
            </p>
          </div>
        )}

        {wsConnected && (
          <div className="text-xs text-slate-500 space-y-1">
            <p className="flex items-center gap-1">
              <Server className="w-3 h-3" /> 服务器: <code className="bg-slate-100 px-1 rounded">{wsDiscovery.connectedServerUrl}</code>
            </p>
            <p className="flex items-center gap-1">
              <Hash className="w-3 h-3" /> 房间: <code className="bg-slate-100 px-1 rounded">{wsDiscovery.currentRoom}</code>
            </p>
            <button
              type="button"
              onClick={handleDisconnectWsServer}
              className="text-xs text-red-500 hover:text-red-600 flex items-center gap-1 mt-1"
            >
              <X className="w-3 h-3" />
              断开连接
            </button>
          </div>
        )}
      </div>

      {/* 附近设备列表 */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-semibold text-slate-700 flex items-center gap-2">
            <Wifi className="w-4 h-4 text-primary" />
            可发现设备
            {wsConnected && (
              <Badge variant="primary" size="sm" className="gap-1">
                <Radio className="w-2.5 h-2.5 animate-pulse" />
                扫描中
              </Badge>
            )}
          </h4>
          <button
            type="button"
            onClick={() => {
              if (wsConnected) {
                // trigger announce
              }
              broadcastDiscovery.stop();
              broadcastDiscovery.start();
            }}
            className="text-xs text-slate-500 hover:text-slate-700 flex items-center gap-1"
          >
            <RefreshCw className="w-3 h-3" />
            刷新
          </button>
        </div>

        {!wsConnected && !broadcastEnabled && (
          <div className="p-4 rounded-lg bg-amber-50 border border-amber-200">
            <div className="flex items-start gap-3">
              <WifiOff className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-medium text-amber-700">自动发现不可用</p>
                <p className="text-xs text-amber-600 mt-1">
                  请先配置并连接信令服务器，或使用下方的手动连接方式
                </p>
              </div>
            </div>
          </div>
        )}

        {allDevices.length === 0 && (wsConnected || broadcastEnabled) && (
          <div className="p-8 rounded-xl border-2 border-dashed border-slate-200 text-center">
            <div className="flex items-center justify-center w-12 h-12 mx-auto rounded-full bg-slate-100 mb-3">
              <Radio className="w-6 h-6 text-slate-400 animate-pulse" />
            </div>
            <p className="text-sm font-medium text-slate-600">正在扫描附近设备...</p>
            <p className="text-xs text-slate-400 mt-1">
              {wsConnected
                ? '请确保另一台设备也连接到了相同的服务器和房间'
                : '请在同一浏览器中打开新的标签页作为另一台设备'}
            </p>
          </div>
        )}

        {allDevices.length > 0 && (
          <div className="space-y-2">
            {allDevices.map((device) => (
              <button
                key={device.key}
                type="button"
                onClick={() => device.connectAction()}
                className="w-full flex items-center justify-between p-4 rounded-xl border border-slate-200 hover:border-primary hover:bg-primary/5 transition-all duration-200 group"
              >
                <div className="flex items-center gap-3">
                  <div className={cn(
                    'w-10 h-10 rounded-lg flex items-center justify-center',
                    device.source === 'lan' ? 'bg-primary/10' : 'bg-accent/10',
                  )}>
                    <Monitor className={cn(
                      'w-5 h-5',
                      device.source === 'lan' ? 'text-primary' : 'text-accent',
                    )} />
                  </div>
                  <div className="text-left">
                    <div className="flex items-center gap-2">
                      <p className="font-medium text-slate-900">{device.name}</p>
                      {getSourceBadge(device.source)}
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {device.source === 'lan' ? '同一局域网内设备 · 点击发起连接' : '本机其他标签页 · 点击发起连接'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-green-500" />
                  <ArrowRight className="w-4 h-4 text-slate-300 group-hover:text-primary transition-colors" />
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 分隔线 + 手动连接入口 */}
      <div className="relative">
        <div className="absolute inset-0 flex items-center">
          <span className="w-full border-t border-slate-200" />
        </div>
        <div className="relative flex justify-center">
          <span className="px-4 bg-white text-xs text-slate-400">或使用手动连接</span>
        </div>
      </div>

      <button
        type="button"
        onClick={() => setView('manual_select_role')}
        className="w-full p-4 rounded-xl border-2 border-dashed border-slate-200 hover:border-primary/50 hover:bg-slate-50 transition-all duration-200"
      >
        <div className="flex items-center justify-center gap-3">
          <QrCode className="w-5 h-5 text-slate-400" />
          <span className="font-medium text-slate-600">使用连接码手动配对</span>
        </div>
      </button>
    </div>
  );

  // ==== 渲染：服务器配置视图 ====
  const renderServerConfigView = () => (
    <div className="space-y-5">
      <button
        type="button"
        onClick={() => setView('discover')}
        className="text-sm text-slate-500 hover:text-slate-700 flex items-center gap-1"
      >
        <ChevronLeft className="w-4 h-4" />
        返回
      </button>
      <div className="p-5 rounded-xl bg-slate-50 border border-slate-200 space-y-4">
        <div className="flex items-center gap-2">
          <Server className="w-5 h-5 text-primary" />
          <h3 className="font-semibold text-slate-900">信令服务器配置</h3>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className="text-xs font-medium text-slate-600 mb-1.5 block">服务器地址</label>
            <input
              type="text"
              value={serverHost}
              onChange={(e) => setServerHost(e.target.value)}
              placeholder="192.168.1.100"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary bg-white"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 mb-1.5 block">端口号</label>
            <input
              type="text"
              value={serverPort}
              onChange={(e) => setServerPort(e.target.value)}
              placeholder="56789"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary bg-white"
            />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600 mb-1.5 block flex items-center gap-1">
              <Hash className="w-3 h-3" /> 房间号
            </label>
            <input
              type="text"
              value={serverRoom}
              onChange={(e) => setServerRoom(e.target.value)}
              placeholder="default"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary bg-white"
            />
          </div>
        </div>
        <div className="p-3 rounded-lg bg-blue-50 border border-blue-100 text-xs text-blue-700 leading-relaxed">
          <p className="font-medium mb-1">📖 如何启动信令服务器：</p>
          <p>1. 在电脑项目根目录打开终端</p>
          <p>2. 运行 <code className="bg-white px-1 rounded font-mono">npm run sync-server</code></p>
          <p>3. 终端会显示本机 IP 地址和端口</p>
          <p>4. 两台设备填相同的地址 + 端口 + 房间号</p>
        </div>
        {wsError && (
          <p className="text-xs text-red-500 flex items-center gap-1">
            <AlertCircle className="w-3 h-3" />
            {wsError}
          </p>
        )}
        <div className="flex gap-2">
          <Button
            variant="primary"
            onClick={handleConnectWsServer}
            loading={wsConnecting}
            icon={<Signal className="w-4 h-4" />}
            className="flex-1"
          >
            {wsConnected ? '重新连接' : '保存并连接'}
          </Button>
          {wsConnected && (
            <Button variant="secondary" onClick={handleDisconnectWsServer}>
              断开
            </Button>
          )}
        </div>
      </div>
    </div>
  );

  // ==== 渲染：手动连接角色选择 ====
  const renderStepManualSelectRole = () => (
    <div className="space-y-6">
      <button
        type="button"
        onClick={() => setView('discover')}
        className="text-sm text-slate-500 hover:text-slate-700 flex items-center gap-1"
      >
        <ChevronLeft className="w-4 h-4" />
        返回
      </button>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <button
          type="button"
          onClick={() => setView('manual_host_waiting')}
          className={cn(
            'group relative p-6 rounded-xl border-2 border-slate-200 bg-white',
            'hover:border-primary hover:bg-primary/5 transition-all duration-200',
            'text-left',
          )}
        >
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
              <Monitor className="w-6 h-6 text-primary" />
            </div>
            <div className="min-w-0 flex-1">
              <h4 className="font-semibold text-slate-900">创建连接</h4>
              <p className="mt-1 text-sm text-slate-500">
                本机作为主机，生成连接码让对方设备扫码或复制连接码
              </p>
            </div>
            <ArrowRight className="w-5 h-5 text-slate-300 group-hover:text-primary transition-colors shrink-0" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => setView('manual_client_paste_offer')}
          className={cn(
            'group relative p-6 rounded-xl border-2 border-slate-200 bg-white',
            'hover:border-accent hover:bg-accent/5 transition-all duration-200',
            'text-left',
          )}
        >
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-xl bg-accent/10 flex items-center justify-center shrink-0">
              <Smartphone className="w-6 h-6 text-accent" />
            </div>
            <div className="min-w-0 flex-1">
              <h4 className="font-semibold text-slate-900">加入连接</h4>
              <p className="mt-1 text-sm text-slate-500">
                粘贴对方设备提供的连接码，加入已有连接
              </p>
            </div>
            <ArrowRight className="w-5 h-5 text-slate-300 group-hover:text-accent transition-colors shrink-0" />
          </div>
        </button>
      </div>
    </div>
  );

  // ==== 渲染：主机等待 ====
  const renderStepManualHostWaiting = () => (
    <div className="space-y-4">
      <button
        type="button"
        onClick={() => setView('manual_select_role')}
        className="text-sm text-slate-500 hover:text-slate-700 flex items-center gap-1"
      >
        <ChevronLeft className="w-4 h-4" />
        返回
      </button>
      <div className="flex items-center justify-center py-4">
        <Badge variant="primary" size="md" className="gap-1.5">
          <Wifi className="w-3 h-3" />
          主机模式
        </Badge>
      </div>
      <p className="text-center text-sm text-slate-500">
        点击下方按钮生成连接码，将连接码提供给对方设备
      </p>
      <div className="flex justify-center gap-3">
        <Button
          variant="primary"
          onClick={handleCreateOffer}
          loading={isProcessing}
          icon={<QrCode className="w-4 h-4" />}
        >
          生成连接码
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          取消
        </Button>
      </div>
    </div>
  );

  // ==== 渲染：主机展示 offer ====
  const renderStepManualHostShowOffer = () => (
    <div className="space-y-4">
      <button
        type="button"
        onClick={() => setView('manual_host_waiting')}
        className="text-sm text-slate-500 hover:text-slate-700 flex items-center gap-1"
      >
        <ChevronLeft className="w-4 h-4" />
        返回
      </button>
      <div className="flex items-center justify-center">
        <Badge variant="primary" size="md" className="gap-1.5">
          <Check className="w-3 h-3" />
          主机模式
        </Badge>
      </div>
      <p className="text-center text-sm text-slate-500">
        将以下连接码复制并发送给对方设备，对方输入后会生成应答码
      </p>
      <div className="relative">
        <textarea
          readOnly
          value={offerData}
          className="w-full h-32 p-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg resize-none"
        />
        <button
          type="button"
          onClick={() => handleCopy(offerData)}
          className={cn(
            'absolute top-2 right-2 p-2 rounded-lg transition-colors',
            copied ? 'bg-green-100 text-green-600' : 'bg-white text-slate-500 hover:bg-slate-100',
          )}
        >
          {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
        </button>
      </div>
      <div className="border-t border-slate-100 pt-4">
        <p className="text-sm font-medium text-slate-700 mb-2">
          粘贴对方的应答码
        </p>
        <textarea
          value={pasteAnswer}
          onChange={(e) => setPasteAnswer(e.target.value)}
          placeholder="在此粘贴对方返回的应答码..."
          className="w-full h-24 p-3 text-xs font-mono border border-slate-200 rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary"
        />
      </div>
      <div className="flex justify-center gap-3">
        <Button
          variant="primary"
          onClick={() => handleAcceptAnswer()}
          loading={isProcessing}
          icon={<ClipboardPaste className="w-4 h-4" />}
        >
          确认连接
        </Button>
        <Button variant="secondary" onClick={handleReset} icon={<RefreshCw className="w-4 h-4" />}>
          重新开始
        </Button>
      </div>
    </div>
  );

  // ==== 渲染：客户端粘贴 offer ====
  const renderStepManualClientPasteOffer = () => (
    <div className="space-y-4">
      <button
        type="button"
        onClick={() => setView('manual_select_role')}
        className="text-sm text-slate-500 hover:text-slate-700 flex items-center gap-1"
      >
        <ChevronLeft className="w-4 h-4" />
        返回
      </button>
      <div className="flex items-center justify-center">
        <Badge variant="accent" size="md" className="gap-1.5">
          <Smartphone className="w-3 h-3" />
          客户端模式
        </Badge>
      </div>
      <p className="text-center text-sm text-slate-500">
        粘贴对方设备提供的连接码
      </p>
      <textarea
        value={pasteOffer}
        onChange={(e) => setPasteOffer(e.target.value)}
        placeholder="在此粘贴连接码..."
        className="w-full h-32 p-3 text-xs font-mono border border-slate-200 rounded-lg resize-none focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary"
      />
      <div className="flex justify-center gap-3">
        <Button
          variant="primary"
          onClick={() => handleAcceptOffer()}
          loading={isProcessing}
          icon={<ClipboardPaste className="w-4 h-4" />}
        >
          生成应答码
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          取消
        </Button>
      </div>
    </div>
  );

  // ==== 渲染：客户端展示 answer ====
  const renderStepManualClientShowAnswer = () => (
    <div className="space-y-4">
      <button
        type="button"
        onClick={() => setView('manual_client_paste_offer')}
        className="text-sm text-slate-500 hover:text-slate-700 flex items-center gap-1"
      >
        <ChevronLeft className="w-4 h-4" />
        返回
      </button>
      <div className="flex items-center justify-center">
        <Badge variant="accent" size="md" className="gap-1.5">
          <Check className="w-3 h-3" />
          客户端模式
        </Badge>
      </div>
      <p className="text-center text-sm text-slate-500">
        将以下应答码复制并发送给对方设备以完成连接
      </p>
      <div className="relative">
        <textarea
          readOnly
          value={answerData}
          className="w-full h-32 p-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg resize-none"
        />
        <button
          type="button"
          onClick={() => handleCopy(answerData)}
          className={cn(
            'absolute top-2 right-2 p-2 rounded-lg transition-colors',
            copied ? 'bg-green-100 text-green-600' : 'bg-white text-slate-500 hover:bg-slate-100',
          )}
        >
          {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
        </button>
      </div>
      <p className="text-center text-sm text-slate-500">
        等待对方确认连接...
      </p>
      <div className="flex justify-center">
        <Button variant="secondary" onClick={handleReset} icon={<RefreshCw className="w-4 h-4" />}>
          重新开始
        </Button>
      </div>
    </div>
  );

  // ==== 渲染：连接中 ====
  const renderConnectingView = () => (
    <div className="space-y-6 py-8 text-center">
      <div className="relative w-20 h-20 mx-auto">
        <div className="absolute inset-0 rounded-full border-4 border-primary/20" />
        <div className="absolute inset-0 rounded-full border-4 border-primary border-t-transparent animate-spin" />
        <div className="absolute inset-0 flex items-center justify-center">
          <Zap className="w-8 h-8 text-primary" />
        </div>
      </div>
      <div>
        <h3 className="text-lg font-semibold text-slate-900">正在连接...</h3>
        <p className="mt-1 text-sm text-slate-500">
          正在与 <span className="font-medium text-slate-700">{connectingTo?.name}</span> 建立连接
        </p>
        {connectingTo?.source && (
          <div className="mt-2 flex justify-center">
            {connectingTo.source === 'lan' ? (
              <Badge variant="primary" size="sm" className="gap-1">
                <Globe2 className="w-2.5 h-2.5" />
                局域网设备
              </Badge>
            ) : (
              <Badge variant="accent" size="sm" className="gap-1">
                <Monitor className="w-2.5 h-2.5" />
                本机标签页
              </Badge>
            )}
          </div>
        )}
      </div>
      <div className="flex items-center justify-center gap-2 text-sm text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin text-primary" />
        <span>正在交换连接信息，请稍候</span>
      </div>
      <div className="flex justify-center">
        <Button variant="secondary" onClick={handleReset}>
          取消
        </Button>
      </div>
    </div>
  );

  // ==== 渲染：已连接 ====
  const renderConnected = () => (
    <div className="space-y-4 text-center">
      <div className="flex items-center justify-center w-16 h-16 mx-auto rounded-full bg-green-100">
        <Check className="w-8 h-8 text-green-600" />
      </div>
      <h3 className="text-lg font-semibold text-slate-900">
        连接成功
      </h3>
      <p className="text-sm text-slate-500">
        已连接到 <span className="font-medium text-slate-700">{peerDevice?.name}</span>
      </p>
    </div>
  );

  return (
    <Card className={className}>
      <CardHeader>
        <div className="flex items-center justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Wifi className="w-5 h-5 text-primary" />
              设备连接
            </CardTitle>
            <CardDescription>
              {isConnected
                ? '与对方设备在同一局域网内建立安全连接'
                : '启动信令服务器后自动发现附近设备，或使用连接码手动配对'}
            </CardDescription>
          </div>
          {isEditingName ? (
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={localDeviceName}
                onChange={(e) => setLocalDeviceName(e.target.value)}
                className="w-32 px-2 py-1 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/50"
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveDeviceName();
                }}
              />
              <Button variant="primary" size="sm" onClick={handleSaveDeviceName}>
                保存
              </Button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setIsEditingName(true)}
              className="text-sm text-slate-500 hover:text-slate-700 hover:bg-slate-100 px-3 py-1 rounded-lg transition-colors"
            >
              本机: {localDeviceName}
            </button>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {error && (
          <div className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />
            <span className="text-sm text-red-600">{error}</span>
          </div>
        )}

        {isConnected && renderConnected()}

        {!isConnected && view === 'discover' && renderDiscoverView()}
        {!isConnected && view === 'server_config' && renderServerConfigView()}
        {!isConnected && view === 'connecting' && renderConnectingView()}
        {!isConnected && view === 'manual_select_role' && renderStepManualSelectRole()}
        {!isConnected && view === 'manual_host_waiting' && renderStepManualHostWaiting()}
        {!isConnected && view === 'manual_host_show_offer' && renderStepManualHostShowOffer()}
        {!isConnected && view === 'manual_client_paste_offer' && renderStepManualClientPasteOffer()}
        {!isConnected && view === 'manual_client_show_answer' && renderStepManualClientShowAnswer()}
      </CardContent>
    </Card>
  );
};

DevicePairing.displayName = 'DevicePairing';

export default DevicePairing;
