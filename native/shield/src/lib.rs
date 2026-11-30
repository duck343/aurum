use adblock::lists::{FilterFormat, FilterSet, ParseOptions};
use adblock::request::Request;
use adblock::resources::{PermissionMask, Resource};
use adblock::Engine;
use napi::bindgen_prelude::*;
use napi_derive::napi;
use std::collections::HashSet;

pub const ALLOW: u32 = 0;
pub const BLOCK: u32 = 1;
pub const REDIRECT: u32 = 2;
pub const REWRITE: u32 = 3;

#[napi(object)]
pub struct ListInput {
    pub text: String,
    pub permissions: Option<u8>,
    pub hosts: Option<bool>,
}

#[napi(object)]
pub struct CheckDetail {
    pub code: u32,
    pub target: String,
}

#[napi(object)]
pub struct CosmeticPayload {
    pub hide_selectors: Vec<String>,
    pub procedural_actions: Vec<String>,
    pub exceptions: Vec<String>,
    pub injected_script: String,
    pub generichide: bool,
}

#[napi]
pub struct Shield {
    engine: Engine,
}

fn parse_resources(json: &str) -> Result<Vec<Resource>> {
    serde_json::from_str(json).map_err(|e| Error::from_reason(format!("resources: {e}")))
}

fn build_engine(lists: Vec<ListInput>, resources_json: Option<String>) -> Result<Engine> {
    let mut set = FilterSet::new(false);
    for list in lists {
        let opts = ParseOptions {
            format: if list.hosts.unwrap_or(false) {
                FilterFormat::Hosts
            } else {
                FilterFormat::Standard
            },
            permissions: PermissionMask::from_bits(list.permissions.unwrap_or(0)),
            ..Default::default()
        };
        set.add_filter_list(list.text, opts);
    }
    let mut engine = Engine::new_with_filter_set(set);
    if let Some(json) = resources_json {
        engine.use_resources(parse_resources(&json)?);
    }
    Ok(engine)
}

fn load_engine(data: &[u8], resources_json: Option<&str>) -> Result<Engine> {
    let mut engine = Engine::new_with_filter_set(FilterSet::new(false));
    engine
        .deserialize(data)
        .map_err(|e| Error::from_reason(format!("deserialize: {e:?}")))?;
    if let Some(json) = resources_json {
        engine.use_resources(parse_resources(json)?);
    }
    Ok(engine)
}

pub struct LoadTask {
    data: Vec<u8>,
    resources_json: Option<String>,
}

impl Task for LoadTask {
    type Output = Engine;
    type JsValue = Shield;

    fn compute(&mut self) -> Result<Engine> {
        let data = std::mem::take(&mut self.data);
        load_engine(&data, self.resources_json.as_deref())
    }

    fn resolve(&mut self, _env: Env, output: Engine) -> Result<Shield> {
        Ok(Shield { engine: output })
    }
}

#[napi]
impl Shield {
    #[napi(factory)]
    pub fn from_lists(lists: Vec<ListInput>, resources_json: Option<String>) -> Result<Shield> {
        Ok(Shield {
            engine: build_engine(lists, resources_json)?,
        })
    }

    #[napi(factory)]
    pub fn from_serialized(data: &[u8], resources_json: Option<String>) -> Result<Shield> {
        Ok(Shield {
            engine: load_engine(data, resources_json.as_deref())?,
        })
    }

    #[napi]
    pub fn load_async(data: &[u8], resources_json: Option<String>) -> AsyncTask<LoadTask> {
        AsyncTask::new(LoadTask {
            data: data.to_vec(),
            resources_json,
        })
    }

    #[napi]
    pub fn serialize(&self) -> Buffer {
        self.engine.serialize().into()
    }

    #[napi]
    pub fn check(
        &self,
        url: String,
        source_url: String,
        request_type: String,
        method: String,
    ) -> Either<u32, CheckDetail> {
        let request = match Request::new(&url, &source_url, &request_type, &method) {
            Ok(request) => request,
            Err(_) => return Either::A(ALLOW),
        };
        let result = self.engine.check_network_request(&request);
        if result.should_block() {
            return match result.redirect {
                Some(target) => Either::B(CheckDetail {
                    code: REDIRECT,
                    target,
                }),
                None => Either::A(BLOCK),
            };
        }
        match result.rewritten_url {
            Some(target) => Either::B(CheckDetail {
                code: REWRITE,
                target,
            }),
            None => Either::A(ALLOW),
        }
    }

    #[napi]
    pub fn csp(&self, url: String, source_url: String, request_type: String) -> Option<String> {
        let request = Request::new(&url, &source_url, &request_type, "get").ok()?;
        self.engine.get_csp_directives(&request)
    }

    #[napi]
    pub fn cosmetic(&self, url: String) -> CosmeticPayload {
        let resources = self.engine.url_cosmetic_resources(&url);
        CosmeticPayload {
            hide_selectors: resources.hide_selectors.into_iter().collect(),
            procedural_actions: resources.procedural_actions.into_iter().collect(),
            exceptions: resources.exceptions.into_iter().collect(),
            injected_script: resources.injected_script,
            generichide: resources.generichide,
        }
    }

    #[napi]
    pub fn hidden_class_id(
        &self,
        classes: Vec<String>,
        ids: Vec<String>,
        exceptions: Vec<String>,
    ) -> Vec<String> {
        let exceptions: HashSet<String> = exceptions.into_iter().collect();
        self.engine
            .hidden_class_id_selectors(classes, ids, &exceptions)
    }
}

#[napi]
pub fn assemble_redirect_resources(web_accessible_dir: String, redirects_path: String) -> Result<String> {
    let resources = adblock::resources::resource_assembler::assemble_web_accessible_resources(
        std::path::Path::new(&web_accessible_dir),
        std::path::Path::new(&redirects_path),
    );
    serde_json::to_string(&resources).map_err(|e| Error::from_reason(format!("resources: {e}")))
}

#[napi]
pub fn site(url: String) -> String {
    adblock::url_parser::parse_url(&url)
        .map(|parsed| parsed.domain().to_string())
        .unwrap_or_default()
}

#[napi]
pub fn version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}
