# -*- coding: utf-8 -*-
"""图标生成脚本（审计 §2.6 #35 / §11：借鉴 duoduo generate_icon.py）。

从单一矢量参数生成全部尺寸的 PNG、ICO 与 Android mipmap，避免手工导出漂移。
依赖 Pillow（仅开发期工具，不进入运行时产物）。

用法：python scripts/gen_icon.py          # 生成全部图标
      python scripts/gen_icon.py --check  # 只校验文件存在且尺寸正确
"""
import struct
import sys
from pathlib import Path

# Pillow 只在「生成」路径需要（画图）；「校验」路径只读 PNG 头部尺寸，用标准库即可。
# 为什么分开放：门禁脚本在 CI 上不装第三方依赖（requirements.txt 明写「全用标准库」），
# 校验步骤若硬依赖 Pillow，CI 上会直接 ModuleNotFoundError 把作业判红。
def _load_pil():
    try:
        from PIL import Image, ImageDraw, ImageFont
    except ImportError as e:      # 只有生成路径缺依赖才算问题
        raise SystemExit("生成图标需要 Pillow：pip install Pillow（校验模式不需要）") from e
    return Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "deploy" / "icons"
FONT = ROOT / "assets" / "MiSans-subset.ttf"
SIZES = [16, 32, 48, 72, 96, 144, 192, 256, 512, 1024]
MIPMAPS = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
BG = (48, 50, 54, 255)       # --ink #303236
FG = (251, 251, 252, 255)    # --surface #fbfbfc
ACCENT = (13, 114, 217, 255) # --primary #0D72D9


def draw_master(size: int = 1024):
    Image, ImageDraw, ImageFont = _load_pil()
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    pad = int(size * 0.06)
    radius = int(size * 0.22)
    d.rounded_rectangle([pad, pad, size - pad, size - pad], radius=radius, fill=BG)
    # 底部一条主色横条（品牌点缀）
    d.rounded_rectangle([int(size * 0.18), int(size * 0.76), int(size * 0.82), int(size * 0.82)], radius=int(size * 0.03), fill=ACCENT)
    font = None
    if FONT.exists():
        try:
            font = ImageFont.truetype(str(FONT), int(size * 0.5))
        except OSError:
            font = None
    text = "债"
    if font is None:
        font = ImageFont.load_default()
    box = d.textbbox((0, 0), text, font=font)
    tw, th = box[2] - box[0], box[3] - box[1]
    d.text(((size - tw) / 2 - box[0], (size * 0.40 - th / 2) - box[1]), text, font=font, fill=FG)
    return img


def png_size(path: Path):
    """读 PNG 尺寸（宽, 高）：只解析 IHDR 块，不解码像素、不依赖 Pillow。

    检出的是 Git LFS 指针文本时（CI 未开 lfs 检出）返回 None——
    此时应报「文件不是 PNG」而不是抛 traceback。
    """
    raw = path.read_bytes()[:24]
    if len(raw) < 24 or raw[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    if raw[12:16] != b"IHDR":
        return None
    w, h = struct.unpack(">II", raw[16:24])
    return w, h


def main() -> int:
    check = "--check" in sys.argv[1:]
    problems = []
    master = None if check else draw_master(1024)
    # 生成路径要用 Pillow 的重采样滤镜（校验路径不需要 Pillow，见 _load_pil 注释）
    lanczos = None if check else _load_pil()[0].LANCZOS
    for s in SIZES:
        p = OUT / f"astralpath-icon-{s}.png"
        if check:
            if not p.exists():
                problems.append(f"缺 {p.relative_to(ROOT)}")
                continue
            got = png_size(p)
            if got is None:
                problems.append(f"{p.name} 不是 PNG（若是 Git LFS 指针，检查 CI 是否开启 lfs 检出）")
            elif got != (s, s):
                problems.append(f"{p.name} 尺寸 {got} != {(s, s)}")
            continue
        p.parent.mkdir(parents=True, exist_ok=True)
        master.resize((s, s), lanczos).save(p, optimize=True)
    ico = OUT / "astralpath-icon.ico"
    if check:
        if not ico.exists():
            problems.append("缺 deploy/icons/astralpath-icon.ico")
    else:
        master.save(ico, sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    for name, s in MIPMAPS.items():
        p = OUT / "android" / f"mipmap-{name}" / "ic_launcher.png"
        if check:
            if not p.exists():
                problems.append(f"缺 {p.relative_to(ROOT)}")
                continue
            got = png_size(p)
            if got is None:
                problems.append(f"{p.relative_to(ROOT)} 不是 PNG（若是 Git LFS 指针，检查 CI 是否开启 lfs 检出）")
            elif got != (s, s):
                problems.append(f"{p.relative_to(ROOT)} 尺寸 {got} != {(s, s)}")
            continue
        p.parent.mkdir(parents=True, exist_ok=True)
        master.resize((s, s), lanczos).save(p, optimize=True)
    if problems:
        print("图标校验 FAILED：")
        for x in problems:
            print("  - " + x)
        return 1
    print(f"图标 {'校验' if check else '生成'} ALL GREEN · {len(SIZES)} 个 PNG + ICO + {len(MIPMAPS)} 个 Android mipmap")
    return 0


if __name__ == "__main__":
    sys.exit(main())
