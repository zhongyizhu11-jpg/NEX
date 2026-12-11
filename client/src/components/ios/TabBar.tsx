import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { activeTabPath, type TabBarPlan } from "./tabBarModel";
import { prefetchRoute } from "@/pages/routeChunks";

/**
 * iOS 底部标签栏。
 *
 * ── 为什么要有它 ──
 *
 * 上一版手机端是「汉堡 → 抽屉」。抽屉的问题不是不好看，是**它把常用的和罕用的
 * 放在同一个深度**：去「转发规则」和去「支付对接」都是点汉堡、找一行、点一下。
 * 而实际使用里前者一天几十次，后者一个月一次。
 *
 * 标签栏把最常去的几个摊开在拇指够得到的地方，一步到位；罕用的收进「更多」，
 * 还是两步。总的点击次数下降，而且**你随时看得见自己在哪一格**。
 *
 * ── 形态 ──
 *
 * 一枚悬浮在屏幕底部的玻璃胶囊（离边 14px、圆角 pill），不是贴着屏幕底边横跨全宽的
 * 一条带子。选中的那一格是一颗主色渐变的药丸、白字 —— 和主按钮、分段控件的选中项
 * 同一个渐变，走 --fx-primary-* 令牌，跟着「默认配色」换。样式在 workspace.css 的
 * .fx-tabbar 那一段。
 *
 * ── 毛玻璃 ──
 *
 * 标签栏是少数**应该**半透明的东西：内容从它底下滑过去时，那一点透出来的颜色
 * 告诉你「下面还有，能继续滚」。这是信息，不是装饰。模糊只在这一枚固定的胶囊上，
 * 滚动的内容本身不模糊 —— 那会卡。
 */
export function IosTabBar({
  plan,
  currentPath,
  onNavigate,
  className,
  highlightOverflow = true,
}: {
  plan: TabBarPlan;
  currentPath: string;
  onNavigate: (path: string) => void;
  className?: string;
  highlightOverflow?: boolean;
}) {
  /*
    按下的那一格先亮，再换页。换页要把整页渲染一遍（转发规则页在慢手机上要一两百毫秒），
    原来高亮跟着路由一起变，手指按下去要等整页画完药丸才挪过去，像没点中。现在药丸先挪、
    浏览器先画出这一帧，下一轮再真正切路由 —— 按下即有反馈，和原生标签栏一个手感。
  */
  const [pendingPath, setPendingPath] = useState<string | null>(null);
  useEffect(() => { setPendingPath(null); }, [currentPath]);
  // 路由没跟着变（被守卫拦下、同一页）时别一直亮着别的格子
  useEffect(() => {
    if (!pendingPath) return;
    const timer = window.setTimeout(() => setPendingPath(null), 2000);
    return () => window.clearTimeout(timer);
  }, [pendingPath]);
  if (!plan.tabs.length) return null;
  const path = pendingPath ?? currentPath;
  const active = highlightOverflow ? activeTabPath(plan, path) : plan.tabs.find((tab) => tab.path === path)?.path;
  const press = (path: string) => {
    if (path === pendingPath) return;
    setPendingPath(path);
    requestAnimationFrame(() => { window.setTimeout(() => onNavigate(path), 0); });
  };

  return (
    <nav aria-label="主导航" className={cn("fx-tabbar", className)}>
      {plan.tabs.map((tab) => {
        const selected = active === tab.path;
        return (
          <button
            key={tab.path}
            type="button"
            /*
              aria-current="page" 而不是只靠颜色：读屏用户和色觉障碍用户都要能
              知道自己在哪一格，而这两个 24px 的图标之间只差一个填充度。
            */
            aria-current={selected ? "page" : undefined}
            onClick={() => press(tab.path)}
            onPointerDown={() => { void prefetchRoute(tab.path); }}
            className={cn(
              "fx-tabbar-item",
              selected && "fx-tabbar-item-active",
            )}
          >
            <tab.icon
              className="h-6 w-6"
              strokeWidth={selected ? 2.2 : 1.7}
              aria-hidden="true"
            />
            <span className="fx-tabbar-label">{tab.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
