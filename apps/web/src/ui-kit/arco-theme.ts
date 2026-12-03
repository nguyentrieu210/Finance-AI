// Shared enterprise UI stack, with Nam Viet's existing theme as the authority.
import '@arco-design/web-react/es/_util/react-19-adapter';
import '@arco-design/web-react/dist/css/arco.css';
import viVN from '@arco-design/web-react/es/locale/vi-VN';
import enUS from '@arco-design/web-react/es/locale/en-US';
export const namVietLocale = {
 ...enUS,...viVN,
 Calendar:{...enUS.Calendar,...viVN.Calendar},
 ColorPicker:{history:'Màu đã dùng',preset:'Màu có sẵn',empty:'Trống',singleColor:'Màu đơn',gradientColor:'Màu chuyển sắc'},
};
