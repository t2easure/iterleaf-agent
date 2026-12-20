// 영어 사전: 한국어 원문 → 영어. 파일별로 나눠 두고 여기서 합친다.
import shell from "./en-shell";
import today from "./en-today";
import subjects from "./en-subjects";
import side from "./en-side";
import core from "./en-core";

export const EN: Record<string, string> = { ...core, ...shell, ...today, ...subjects, ...side };
