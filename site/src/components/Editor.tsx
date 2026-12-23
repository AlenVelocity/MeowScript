"use client";

import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentLess, indentMore } from "@codemirror/commands";
import { bracketMatching, indentOnInput, indentUnit } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import {
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { useEffect, useRef } from "react";
import { meowscript, meowTheme } from "@/lib/meowscript-language";

interface Props {
  value: string;
  onChange: (value: string) => void;
  onRun: () => void;
  /** Where the text cursor is in the viewport, after typing or moving it. */
  onCaret?: (x: number, y: number) => void;
  /**
   * Hands over a way to measure the lines again. CodeMirror measures what is on screen, so it gets
   * them wrong while something around the editor is squashed or tilted.
   */
  onReady?: (measure: () => void) => void;
  ariaLabel?: string;
  /** The id of an element that says how to leave the editor by keyboard. */
  describedBy?: string;
}

export function Editor({ value, onChange, onRun, onCaret, onReady, ariaLabel = "MeowScript source", describedBy }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  // The editor is built once; these refs let its callbacks see the latest props.
  const onChangeRef = useRef(onChange);
  const onRunRef = useRef(onRun);
  const onCaretRef = useRef(onCaret);
  useEffect(() => {
    onChangeRef.current = onChange;
    onRunRef.current = onRun;
    onCaretRef.current = onCaret;
  });

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let settled = false;
    const view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightSpecialChars(),
          history(),
          drawSelection(),
          dropCursor(),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          highlightActiveLine(),
          indentUnit.of("    "),
          keymap.of([
            {
              key: "Mod-Enter",
              run: () => {
                onRunRef.current();
                return true;
              },
            },
            ...closeBracketsKeymap,
            ...defaultKeymap,
            ...historyKeymap,
            // Until something has been typed or clicked, Tab is on its way through.
            { key: "Tab", run: (view) => settled && indentMore(view), shift: (view) => settled && indentLess(view) },
          ]),
          meowscript(),
          meowTheme,
          EditorView.domEventHandlers({
            blur: () => void (settled = false),
            mousedown: () => void (settled = true),
          }),
          // Tab indents, so people who can't click need to be told how to leave.
          EditorView.contentAttributes.of({
            "aria-label": ariaLabel,
            ...(describedBy && { "aria-describedby": describedBy }),
          }),
          EditorView.updateListener.of((update) => {
            if (update.transactions.some((tr) => tr.isUserEvent("input") || tr.isUserEvent("delete") || tr.isUserEvent("select"))) settled = true;
            if (update.docChanged) onChangeRef.current(update.state.doc.toString());
            if (update.view.hasFocus && (update.docChanged || update.selectionSet)) {
              // Reading the position has to wait until CodeMirror has finished drawing.
              update.view.requestMeasure({
                key: "caret",
                read: (v) => v.coordsAtPos(v.state.selection.main.head),
                write: (at) => at && onCaretRef.current?.(at.left, at.bottom),
              });
            }
          }),
        ],
      }),
    });
    viewRef.current = view;
    onReady?.(() => view.requestMeasure());
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({ changes: { from: 0, to: current.length, insert: value } });
    }
  }, [value]);

  return <div ref={hostRef} className="h-full min-h-0" />;
}
