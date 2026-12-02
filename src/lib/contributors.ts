/**
 * 「开发者感谢」名单：右下角挂件（ThanksDock）的唯一数据源。
 *
 * 新增一位只需往数组里加一条：头像放 public/avatars/（务必先压到 64px 级 WebP，
 * 单张 <1KB，别把原图塞进安装包）；没有头像就留空，用 initial 生成文字占位，零资源。
 * 头像与姓名整块都是链接，点哪都能跳主页。
 */
export type Contributor = {
  name: string;
  homepage: string;
  site: string;
  initial: string;
  avatar?: string;
};

export const CONTRIBUTORS: Contributor[] = [
  {
    name: '阿川',
    homepage: 'https://www.douyin.com/user/self?from_tab_name=main&showSubTab=video&showTab=post',
    site: '抖音主页',
    initial: '阿',
  },
  {
    name: '庞宇小站网络',
    homepage: 'https://github.com/liupangyu',
    site: 'github.com/liupangyu',
    initial: '庞',
    avatar: '/avatars/pangyu.webp',
  },
  {
    name: 'lucid',
    homepage: 'https://www.douyin.com/user/MS4wLjABAAAAUPe2w_3SMwdUn6YFpTafDFxaZsLZWzxc?from_tab_name=main&is_search=1&list_name=follow&nt=0',
    site: '抖音主页',
    initial: 'L',
  },
];
