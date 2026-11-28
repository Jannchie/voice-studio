"""可替换底层模型的 TTS 服务。

分层：
- domain：与具体模型无关的请求、结果、能力描述
- engine：所有模型适配器都要实现的 TTSEngine 接口
- adapters：各个模型的适配器（indextts、fake……）
- runtime：引擎的加载、串行执行与生命周期
- api：FastAPI HTTP 层
"""
