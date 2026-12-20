import path from "node:path";
/** 앱 데이터 폴더. 데모(`npm run demo`)는 ITERLEAF_DATA_DIR로 따로 두어 실제 공부 데이터와 섞이지 않게 한다 */
export const DATA_ROOT = process.env.ITERLEAF_DATA_DIR ? path.resolve(process.env.ITERLEAF_DATA_DIR) : path.join(process.cwd(), "data");
