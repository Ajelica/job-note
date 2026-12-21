import { exampleData, seed } from "./browser.mjs";

export async function twoJobs(page) {
  const data = await exampleData(page);
  data.settings.aiConsent = true;
  const first = data.jds[0];
  Object.assign(first, { company: "같은 회사", title: "기획" });
  data.jds.push({ ...first, id: "jd2", key: "sample:9", title: "개발", requirements: [] });
  data.cover[0].text = "미분류 글";
  data.cover[1].jdId = "jd1";
  data.cover[1].text = "번호가 일치하는 글";
  data.interview.intro = "미분류 자기소개";
  data.interview.keywords = [{ text: "검증", jdId: "jd2" }, { text: "보존", jdId: "없는 공고" }];
  await seed(page, data);
  return data;
}
