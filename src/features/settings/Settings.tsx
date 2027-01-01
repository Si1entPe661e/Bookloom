import { useEffect, useState } from "react";
import {
  account,
  cancelSignIn,
  connect,
  signIn,
  signOut,
} from "../../app/codex";
import { preferences, type Appearance } from "../../app/preferences";
import { useStore } from "../../app/store";
import { ui } from "../../app/ui";
import type { WireConnection } from "../../codex/wire";
import {
  appVersion,
  checkForUpdate,
  installUpdate,
  openRelease,
  updatesAvailable,
  watchUpdate,
  type UpdateState,
} from "../../platform/update";
import { Button, Row, Segmented, SelectRow } from "../../ui/controls";
import { Dialog } from "../../ui/layers";

const efforts: Record<string, string> = {
  low: "快",
  medium: "均衡",
  high: "细致",
};
const span = (minutes: number | null) =>
  !minutes
    ? "用量"
    : minutes >= 10_000
      ? "本周已用"
      : minutes >= 1440
        ? `${Math.round(minutes / 1440)} 天内已用`
        : `${Math.round(minutes / 60)} 小时内已用`;

export default function Settings() {
  const open = useStore(ui, (state) => state.dialog === "settings");
  const { appearance, model, effort } = useStore(preferences, (state) => state);
  const { status, connection, message } = useStore(account, (state) => state);
  useEffect(() => {
    if (open) void connect();
  }, [open]);
  const models = connection?.models || [];
  const current =
    models.find((item) => item.id === model) ||
    models.find((item) => item.isDefault) ||
    models[0];
  const levels = Object.keys(efforts).filter((level) =>
    current?.efforts.includes(level),
  );
  return (
    <Dialog
      open={open}
      title="设置"
      width={460}
      onClose={() => ui.set({ dialog: null })}
    >
      <div className="rows settings">
        <Row label="外观">
          <Segmented<Appearance>
            label="外观"
            value={appearance}
            options={[
              { value: "system", label: "跟随系统" },
              { value: "light", label: "浅色" },
              { value: "dark", label: "深色" },
            ]}
            onChange={(appearance) => preferences.set({ appearance })}
          />
        </Row>
        <h3>ChatGPT 账户</h3>
        {status === "ready" && connection ? (
          <>
            <Row label={<Account connection={connection} />}>
              <Button small onClick={() => void signOut()}>
                退出登录
              </Button>
            </Row>
            {models.length > 1 && (
              <SelectRow
                label="模型"
                value={current?.id || ""}
                options={models.map(({ id, name }) => ({
                  value: id,
                  label: name,
                }))}
                onChange={(model) => preferences.set({ model })}
              />
            )}
            {levels.length > 1 && (
              <Row label="速度">
                <Segmented
                  label="速度"
                  value={levels.includes(effort) ? effort : levels[0]}
                  options={levels.map((level) => ({
                    value: level,
                    label: efforts[level],
                  }))}
                  onChange={(effort) => preferences.set({ effort })}
                />
              </Row>
            )}
          </>
        ) : status === "signingIn" ? (
          <Row label="请在浏览器中完成登录">
            <Button small onClick={() => void cancelSignIn()}>
              取消
            </Button>
          </Row>
        ) : status === "missing" ? (
          <CodexPath message={message} />
        ) : status === "signedOut" ? (
          <Row label={message || "排版和画图使用 ChatGPT 订阅"}>
            <Button small tone="primary" onClick={() => void signIn()}>
              登录
            </Button>
          </Row>
        ) : status === "failed" ? (
          <Row label={message}>
            <Button small onClick={() => void connect(false)}>
              重新连接
            </Button>
          </Row>
        ) : (
          <Row label="正在连接">{null}</Row>
        )}
        {updatesAvailable() && <Version />}
      </div>
    </Dialog>
  );
}

function Account({ connection }: { connection: WireConnection }) {
  const [main] = connection.rateLimits || [];
  const limits = [main?.primary, main?.secondary].filter(
    (limit) => !!limit && limit.usedPercent !== null,
  );
  return (
    <>
      <span className="clip">{connection.email || "已登录"}</span>
      {limits.length > 0 && (
        <small>
          {limits
            .map(
              (limit) =>
                `${span(limit!.windowDurationMins)} ${Math.round(limit!.usedPercent!)}%`,
            )
            .join("，")}
        </small>
      )}
    </>
  );
}
// Codex can be installed somewhere it is not looked for.
function CodexPath({ message }: { message: string }) {
  const path = useStore(preferences, (state) => state.codexPath);
  const [value, setValue] = useState(path);
  return (
    <>
      <p className="dim">{message}</p>
      <Row
        label={
          <input
            className="field"
            aria-label="Codex 的位置"
            placeholder="Codex 的位置"
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        }
      >
        <Button
          small
          onClick={() => {
            preferences.set({ codexPath: value });
            void connect(false);
          }}
        >
          重新连接
        </Button>
      </Row>
    </>
  );
}
function Version() {
  const [version, setVersion] = useState("");
  const [update, setUpdate] = useState<UpdateState>({ status: "idle" });
  useEffect(() => void appVersion().then(setVersion), []);
  useEffect(() => watchUpdate(setUpdate), []);
  const text =
    update.status === "checking"
      ? "正在检查"
      : update.status === "latest"
        ? "已是最新版本"
        : update.status === "downloading"
          ? `正在下载 ${update.version}，${Math.round(update.percent)}%`
          : update.status === "ready" || update.status === "manual"
            ? `${update.version} 可以安装`
            : update.status === "failed"
              ? update.message
              : "";
  return (
    <>
      <h3>Bookloom {version}</h3>
      <Row label={text || "自动检查更新"}>
        {update.status === "ready" ? (
          <Button small tone="primary" onClick={() => void installUpdate()}>
            重新打开并更新
          </Button>
        ) : update.status === "manual" ? (
          <Button small onClick={() => void openRelease()}>
            下载
          </Button>
        ) : (
          <Button
            small
            disabled={["checking", "downloading"].includes(update.status)}
            onClick={() => void checkForUpdate()}
          >
            检查更新
          </Button>
        )}
      </Row>
    </>
  );
}
