"""Standalone monitor. Closing this window never terminates the worker."""
import os
import tkinter as tk
from tkinter import ttk
from datetime import datetime
from urllib.parse import quote
from task_center import dispatch, HOME

BG="#f2f6f5"
INK="#142f2c"
GREEN="#12695c"
MUTED="#526b68"
LABELS=dict(queued="等待中",running="处理中",done="已完成",failed="失败",partial="需核对",cancelled="已取消")


def install_pin(app, parent, directory=HOME):
    """A per-user window preference, separate from the queue and the vault."""
    flag = directory / "desktop-topmost"
    pinned = flag.is_file()
    app.attributes("-topmost", pinned)
    bar = tk.Frame(parent,bg=BG)
    bar.grid(row=0,column=0,sticky="e",pady=(0,8))
    icon = tk.Canvas(bar,width=18,height=18,highlightthickness=0)
    icon.pack(side="left",padx=(8,0))
    def paint():
        bg,fg=(GREEN,"white") if pinned else ("#dfebe8",GREEN)
        bar.configure(bg=bg)
        icon.configure(bg=bg)
        icon.delete("all")
        icon.create_polygon(5,2,13,2,12,4,12,8,15,11,3,11,6,8,6,4,fill=fg)
        icon.create_line(9,10,9,17,width=2,fill=fg)
        toggle.configure(text="已置顶" if pinned else "置顶",bg=bg,fg=fg,activebackground=bg,activeforeground=fg)
    def switch(event=None):
        nonlocal pinned
        pinned=not pinned
        app.attributes("-topmost",pinned)
        paint()
        try:
            directory.mkdir(parents=True,exist_ok=True)
            if pinned:
                flag.touch(exist_ok=True)
            else:
                flag.unlink(missing_ok=True)
        except OSError:
            toggle.configure(text="仅本次置顶" if pinned else "仅本次取消")
    toggle=tk.Button(bar,command=switch,relief="flat",bd=0,font=("Microsoft YaHei UI",10),
                     cursor="hand2",padx=7,pady=4)
    toggle.pack(side="left")
    icon.configure(cursor="hand2")
    icon.bind("<Button-1>",switch)
    bar.bind("<Button-1>",switch)
    paint()
    return toggle


def main():
    if os.name=="nt":
        import ctypes
        ctypes.windll.shcore.SetProcessDpiAwareness(1)
    app=tk.Tk()
    app.title("都到碗里来 · 本机任务看板")
    scale=app.winfo_fpixels("1i")/96
    app.geometry(f"{int(scale*820)}x{int(scale*540)}")
    app.minsize(int(scale*650),int(scale*400))
    app.configure(bg=BG)
    font="Microsoft YaHei UI"
    style=ttk.Style(app)
    style.theme_use("clam")
    style.configure("Treeview",font=(font,10),rowheight=int(36*scale),background="white",foreground=INK,borderwidth=0)
    style.configure("Treeview.Heading",font=(font,9,"bold"),background="#dfebe8",foreground="#30544e",padding=6,borderwidth=0)
    style.map("Treeview",background=[("selected","#ceebe2")],foreground=[("selected",INK)])
    style.configure("TButton",font=(font,10),padding=(12,6),foreground=GREEN)
    style.configure("Green.TButton",foreground="white",background=GREEN)
    style.map("Green.TButton",background=[("active","#0a5449"),("disabled","#aebfbb")])
    style.configure("Horizontal.TProgressbar",background=GREEN,troughcolor="#dce7e4",borderwidth=0)
    wrapper=tk.Frame(app,bg=BG,padx=20,pady=18)
    wrapper.pack(fill="both",expand=True)
    wrapper.columnconfigure(0,weight=1)
    wrapper.rowconfigure(2,weight=1)
    def label(row,size,color,text="",bold=False):
        lab=tk.Label(wrapper,text=text,bg=BG,fg=color,anchor="w",justify="left",font=(font,size,"bold" if bold else "normal"))
        lab.grid(row=row,column=0,sticky="ew",pady=(0,8))
        return lab
    label(0,16,INK,"都到碗里来   /   炼丹任务",True)
    install_pin(app,wrapper)
    status=label(1,10,GREEN)
    holder=tk.Frame(wrapper,bg="white")
    holder.grid(row=2,column=0,sticky="nsew")
    tree=ttk.Treeview(holder,columns=("state","site","title","time"),show="headings",selectmode="browse")
    scroll=ttk.Scrollbar(holder,orient="vertical",command=tree.yview)
    tree.configure(yscrollcommand=scroll.set)
    scroll.pack(side="right",fill="y")
    tree.pack(fill="both",expand=True)
    for key,title,width in [("state","进度",102),("site","来源",76),("title","作品",345),("time","提交时间",125)]:
        tree.heading(key,text=title,anchor="w")
        tree.column(key,anchor="w",width=int(width*scale),stretch=key=="title")
    tree.tag_configure("warning",foreground="#9c4f1e")
    tree.tag_configure("running",foreground=GREEN)
    detail=label(3,10,INK)
    detail.configure(wraplength=int(scale*595))
    bar=ttk.Progressbar(wrapper,maximum=100)
    bar.grid(row=4,column=0,sticky="ew",pady=(0,12))
    controls=tk.Frame(wrapper,bg=BG)
    controls.grid(row=5,column=0,sticky="ew")
    def timeline():
        try:
            os.startfile(os.path.join(os.path.dirname(os.path.abspath(__file__)), "弹幕对照.html"))
        except OSError:
            detail.configure(text="请检查本机服务目录中的弹幕对照.html 和默认浏览器。")
    ttk.Button(controls,text="弹幕对照",command=timeline).pack(side="left")
    jobs={}
    def selected():
        ids=tree.selection()
        return jobs.get(ids[0],{}) if ids else {}
    def display(*_):
        job=selected()
        detail.configure(text=job.get("detail","暂无任务，可在浏览器侧栏提交作品。"))
        bar.configure(value=job.get("progress") or 0)
        if job.get("progress") is None:
            bar.grid_remove()
        else:
            bar.grid()
        view.configure(state="normal" if job.get("result") else "disabled")
        retry.configure(state="normal" if job.get("state")=="failed" and job["available"] else "disabled")
        cancel.configure(state="normal" if job.get("state")=="queued" else "disabled")
    def open_note(*_):
        r=selected().get("result")
        if r:
            try:
                os.startfile("obsidian://open?vault="+quote(r["vault"],safe="")+"&file="+quote(r["relative"],safe=""))
            except OSError:
                detail.configure(text=r["path"])
    def refresh(action="board"):
        try:
            res=dispatch(dict(action=action,id=selected().get("id")))
            if not res.get("ok"):
                status.configure(text=res["error"])
                return
            jobs.clear()
            jobs.update({j["id"]:j for j in res["jobs"]})
            status.configure(text=f"进行中及排队  {res['active']}     ·     最近  {len(jobs)}  项     ·     自动同步")
            for key in tree.get_children():
                if key not in jobs:
                    tree.delete(key)
            for i,(key,j) in enumerate(jobs.items()):
                state=j["state"]
                text=LABELS[state] if j["progress"] is None else f"转写 {j['progress']}%"
                stamp=datetime.fromtimestamp(j["created"]).strftime("%m-%d %H:%M")
                if not tree.exists(key):
                    tree.insert("",i,iid=key)
                tree.move(key,"",i)
                tag="warning" if state in ("failed","partial") else state
                tree.item(key,values=(text,j["platform"],j["title"],stamp),tags=(tag,))
            if not tree.selection() and jobs:
                tree.selection_set(next(iter(jobs)))
            display()
        except Exception:
            status.configure(text="同步失败，请检查本机任务目录")
    def tick():
        refresh()
        app.after(1800,tick)
    def open_gallery():
        try:
            dispatch({"action":"home"})
        except Exception:
            detail.configure(text="请在 Obsidian 库中打开 00 首页")
    def button(text,command,style="TButton"):
        b=ttk.Button(controls,text=text,command=command,style=style)
        b.pack(side="right",padx=(6,0))
        return b
    button("作品首页",open_gallery,"Green.TButton")
    view=button("打开作品",open_note)
    retry=button("重试",lambda:refresh("retry"))
    cancel=button("取消排队",lambda:refresh("cancel"))
    tree.bind("<<TreeviewSelect>>",display)
    tree.bind("<Double-1>",open_note)
    tick()
    app.mainloop()


if __name__=="__main__":
    main()
