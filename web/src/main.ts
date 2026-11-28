import { createApp } from "vue";
import App from "./App.vue";
import { checkDictionaries, i18n } from "./i18n";
import "./style.css";

checkDictionaries();
createApp(App).use(i18n).mount("#app");
